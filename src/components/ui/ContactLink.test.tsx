import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmailLink, PhoneLink } from "./ContactLink";

describe("PhoneLink and EmailLink", () => {
  it("dials the number and leaves the extension as text", () => {
    render(<PhoneLink value="02-123-4567 ต่อ 89" />);
    expect(
      screen.getByRole("link", { name: "02-123-4567 ต่อ 89" }),
    ).toHaveAttribute("href", "tel:021234567");
  });

  it("keeps text without a number or an address as text", () => {
    render(
      <>
        <PhoneLink value="ติดต่อฝ่ายขาย" />
        <EmailLink value="ask the office" plain />
      </>,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("ติดต่อฝ่ายขาย")).toBeVisible();
    expect(screen.getByText("ask the office")).toBeVisible();
  });

  it.each(["@line-id", "Call @ reception", "no-at", "sales@localhost"])(
    "keeps %s as text, not an email link",
    (value) => {
      render(<EmailLink value={value} />);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByText(value)).toBeVisible();
    },
  );

  it.each([
    "02-123-4567 9:00-17:00",
    "02-123-4567 (24h)",
    "02-123-4567 (89)",
    "02-123-4567 081-234-5678",
  ])("shows all of %s and dials its first number", (value) => {
    render(<PhoneLink value={value} />);
    expect(screen.getByRole("link", { name: value })).toHaveAttribute(
      "href",
      "tel:021234567",
    );
  });

  it("opens a message to the address, with an icon unless plain", () => {
    const { container, rerender } = render(
      <EmailLink value="a+b@example.com" />,
    );
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "mailto:a%2Bb@example.com",
    );
    expect(container.querySelector("svg")).toBeInTheDocument();
    rerender(<EmailLink value="a+b@example.com" plain />);
    expect(container.querySelector("svg")).not.toBeInTheDocument();
  });
});
