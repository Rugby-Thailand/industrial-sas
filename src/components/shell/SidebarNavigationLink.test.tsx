import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({
  prefetch: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => router,
  Link: ({
    prefetch,
    onNavigate: _onNavigate,
    ...props
  }: ComponentProps<"a"> & {
    prefetch?: boolean | "auto" | null;
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => <a {...props} data-prefetch={String(prefetch)} />,
}));

import { SidebarNavigationLink } from "./SidebarNavigationLink";

beforeEach(() => {
  router.prefetch.mockReset();
});

it("defaults to prefetch={false} and prefetches once per href on pointer, focus, or touch intent", () => {
  const onPointerEnter = vi.fn();
  const onFocus = vi.fn();
  const onTouchStart = vi.fn();
  const view = render(
    <SidebarNavigationLink
      href="/master-data/storage-layouts"
      onPointerEnter={onPointerEnter}
      onFocus={onFocus}
      onTouchStart={onTouchStart}
    >
      Buildings
    </SidebarNavigationLink>,
  );

  const link = screen.getByRole("link", { name: "Buildings" });
  expect(link).toHaveAttribute("data-prefetch", "false");
  expect(router.prefetch).not.toHaveBeenCalled();

  fireEvent.pointerEnter(link);
  fireEvent.focus(link);
  fireEvent.touchStart(link);
  expect(router.prefetch).toHaveBeenCalledTimes(1);
  expect(router.prefetch).toHaveBeenCalledWith("/master-data/storage-layouts");
  expect(onPointerEnter).toHaveBeenCalledOnce();
  expect(onFocus).toHaveBeenCalledOnce();
  expect(onTouchStart).toHaveBeenCalledOnce();

  view.rerender(
    <SidebarNavigationLink href="/hr/today">Today</SidebarNavigationLink>,
  );
  fireEvent.touchStart(screen.getByRole("link", { name: "Today" }));
  expect(router.prefetch).toHaveBeenCalledTimes(2);
  expect(router.prefetch).toHaveBeenLastCalledWith("/hr/today");
});

it("respects an explicit prefetch opt-out without intent prefetching", () => {
  render(
    <SidebarNavigationLink href="/hr/profile" prefetch={false}>
      Profile
    </SidebarNavigationLink>,
  );
  const link = screen.getByRole("link", { name: "Profile" });
  expect(link).toHaveAttribute("data-prefetch", "false");
  fireEvent.pointerEnter(link);
  fireEvent.focus(link);
  fireEvent.touchStart(link);
  expect(router.prefetch).not.toHaveBeenCalled();
});

it("passes through an explicit prefetch={true} value", () => {
  render(
    <SidebarNavigationLink href="/dashboard" prefetch={true}>
      Home
    </SidebarNavigationLink>,
  );
  const link = screen.getByRole("link", { name: "Home" });
  expect(link).toHaveAttribute("data-prefetch", "true");
  fireEvent.pointerEnter(link);
  expect(router.prefetch).not.toHaveBeenCalled();
});
