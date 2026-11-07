import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useState } from "react";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FloorMapCameraControls } from "./FloorMapCameraControls";
import { useFloorMapCamera } from "./useFloorMapCamera";

function Camera({ phone = false }: { phone?: boolean }) {
  const camera = useFloorMapCamera();
  const [labels, setLabels] = useState(true);
  return (
    <FloorMapCameraControls
      camera={camera}
      hasPdCells={false}
      baseLabel="Building footprint"
      showLocationLabels={labels}
      onLocationLabelsChange={setLabels}
      modeInDisplay={phone}
    >
      <p>Existing area legend</p>
    </FloorMapCameraControls>
  );
}

describe("owned camera composition", () => {
  it("keeps default controls and real camera limits without a composition callback", () => {
    renderWithIntl(<Camera />, { locale: "en", workspace: false });
    expect(screen.getAllByRole("group", { name: "Floor view" })).toHaveLength(
      1,
    );
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    const zoomOut = screen.getByRole("button", { name: "Zoom out" });
    expect(zoomOut).toBeDisabled();
    for (let i = 0; i < 20; i++) fireEvent.click(zoomIn);
    expect(zoomIn).toBeDisabled();
    expect(zoomOut).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Fit floor to view" }));
    expect(zoomOut).toBeDisabled();
    expect(zoomIn).toBeEnabled();
    expect(
      screen.getAllByRole("button", { name: "Display options" }),
    ).toHaveLength(1);
  });

  it.each([
    {
      locale: "en" as const,
      display: "Display options",
      plan: "2D plan",
      three: "3D view",
      rotate: "Rotate view",
      packages: "Show pallet footprints",
    },
    {
      locale: "th" as const,
      display: "การแสดงผล",
      plan: "ผัง 2D",
      three: "มุมมอง 3D",
      rotate: "หมุนมุมมอง",
      packages: "แสดงตำแหน่งพาเลท",
    },
  ])(
    "places one phone mode toggle in Display options and returns Escape focus ($locale)",
    async ({ locale, display, plan, three, rotate, packages }) => {
      const user = userEvent.setup();
      renderWithIntl(<Camera phone />, { locale, workspace: false });
      const trigger = screen.getByRole("button", { name: display });
      expect(
        screen.queryByRole("button", { name: plan }),
      ).not.toBeInTheDocument();
      await user.click(trigger);
      const popup = screen.getByRole("dialog");
      expect(within(popup).getAllByRole("button", { name: plan })).toHaveLength(
        1,
      );
      expect(screen.getAllByRole("button", { name: three })).toHaveLength(1);
      expect(
        within(popup).getByRole("button", { name: rotate }),
      ).toBeDisabled();
      await user.click(within(popup).getByRole("button", { name: three }));
      expect(
        within(popup).getByRole("button", { name: three }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        within(popup).getByRole("button", { name: packages }),
      ).toBeDisabled();
      expect(within(popup).getByRole("button", { name: rotate })).toBeEnabled();
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(trigger).toHaveFocus();
    },
  );

  it("keeps an open display disclosure and camera state while the phone presentation changes", async () => {
    const user = userEvent.setup();
    const view = renderWithIntl(<Camera phone />, {
      locale: "en",
      workspace: false,
      preserveProviders: true,
    });
    const trigger = screen.getByRole("button", { name: "Display options" });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "3D view" }));
    const popup = screen.getByRole("dialog");
    view.rerender(<Camera />);
    expect(screen.getByRole("dialog")).toBe(popup);
    expect(screen.getByRole("button", { name: "Display options" })).toBe(
      trigger,
    );
    expect(screen.getAllByRole("button", { name: "3D view" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "3D view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(trigger).toHaveFocus();
    view.rerender(<Camera phone />);
    expect(screen.getByRole("dialog")).toBe(popup);
    expect(
      within(popup).getByRole("button", { name: "3D view" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
