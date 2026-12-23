import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TextLink } from "./TextLink";

vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

it("links with a phone tap height that a mouse layout drops", () => {
  render(
    <TextLink href="/hr/requests" className="text-xs" data-testid="link">
      View all
    </TextLink>,
  );
  const link = screen.getByRole("link", { name: "View all" });
  expect(link).toHaveAttribute("href", "/hr/requests");
  expect(link).toHaveAttribute("data-testid", "link");
  expect(link).toHaveClass("min-h-touch", "dense:min-h-6", "text-xs");
  expect(link).not.toHaveClass("text-sm");
});
