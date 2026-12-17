import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { SectionHeader } from "./SectionHeader";

describe("SectionHeader", () => {
  it("hides helpText behind a compact info popup instead of printing it under the heading", () => {
    renderWithIntl(
      <SectionHeader
        title="Roles"
        helpText="Choose what each role can view or change."
      />,
      { locale: "en" },
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Roles" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Choose what each role can view or change."),
    ).not.toBeInTheDocument();

    const trigger = screen.getByRole("button", { name: "About Roles" });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Roles" });
    expect(
      within(dialog).getByText("Choose what each role can view or change."),
    ).toBeVisible();
  });

  it("renders inline meta beside the heading and omits empty helpText or actions", () => {
    const { container } = renderWithIntl(
      <SectionHeader
        level={3}
        title="Holidays"
        meta="12 holidays"
        helpText=""
        actions={null}
      />,
      { locale: "en" },
    );

    expect(
      screen.getByRole("heading", { level: 3, name: "Holidays" }),
    ).toBeInTheDocument();
    expect(screen.getByText("12 holidays")).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.firstElementChild?.children).toHaveLength(1);
  });

  it("keeps a zero count and omits blank help and actions", () => {
    const { container } = renderWithIntl(
      <SectionHeader title="Open" meta={0} helpText="  " actions="" />,
    );
    expect(screen.getByText("0")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.firstElementChild?.children).toHaveLength(1);
  });

  it("localizes the section info trigger in Thai", () => {
    renderWithIntl(
      <SectionHeader title="บทบาท" helpText="เลือกสิทธิ์ของแต่ละบทบาท" />,
      { locale: "th" },
    );
    fireEvent.click(screen.getByRole("button", { name: "คำอธิบาย บทบาท" }));
    expect(
      within(screen.getByRole("dialog", { name: "บทบาท" })).getByText(
        "เลือกสิทธิ์ของแต่ละบทบาท",
      ),
    ).toBeVisible();
  });
});
