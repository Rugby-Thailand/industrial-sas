import type { ComponentProps } from "react";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { PageHeader } from "./PageHeader";

describe("PageHeader", () => {
  it("keeps the title as the single h1 and hides the description by default", () => {
    renderWithIntl(<PageHeader title="งานคลัง" helpText="คำอธิบายหน้า" />);

    expect(
      screen.getByRole("heading", { level: 1, name: "งานคลัง" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("คำอธิบายหน้า")).not.toBeInTheDocument();
  });

  it("opens help in a labelled dialog and closes it without expanding the header", () => {
    const { container } = renderWithIntl(
      <PageHeader title="งานคลัง" helpText="คำอธิบายหน้า" />,
    );
    const trigger = screen.getByRole("button", { name: "เกี่ยวกับหน้านี้" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "งานคลัง" });
    expect(within(dialog).getByText("คำอธิบายหน้า")).toBeVisible();
    expect(container.querySelector("header")).not.toHaveTextContent(
      "คำอธิบายหน้า",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "ปิด" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the breadcrumb trail with the title as the current page", () => {
    renderWithIntl(
      <PageHeader
        title="พาเลท P-000001"
        breadcrumbs={[
          { label: "สินค้าสำเร็จรูป", href: "/finished-goods" },
          { label: "กล่อง A", href: "/finished-goods/products/p1" },
        ]}
      />,
    );
    const trail = screen.getByRole("navigation");
    expect(
      within(trail).getByRole("link", { name: "สินค้าสำเร็จรูป" }),
    ).toHaveAttribute("href", "/finished-goods");
    expect(
      within(trail).getByRole("link", { name: "กล่อง A" }),
    ).toHaveAttribute("href", "/finished-goods/products/p1");
    expect(within(trail).getByText("พาเลท P-000001")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("renders no breadcrumb on top-level pages", () => {
    renderWithIntl(<PageHeader title="งานคลัง" />);

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("renders no toggle when there is no description", () => {
    renderWithIntl(<PageHeader title="งานคลัง" />);

    expect(
      screen.queryByRole("button", { name: "เกี่ยวกับหน้านี้" }),
    ).not.toBeInTheDocument();
  });

  it("puts a back button before the title unless the page opts out", () => {
    const { rerender } = renderWithIntl(
      <PageHeader title="งานคลัง" backFallbackHref="/finished-goods" />,
    );
    expect(screen.getByRole("button", { name: "ย้อนกลับ" })).toBeVisible();
    rerender(<PageHeader title="งานคลัง" showBack={false} />);
    expect(
      screen.queryByRole("button", { name: "ย้อนกลับ" }),
    ).not.toBeInTheDocument();
  });

  it("picks basis-40 when bare, basis-56 with helpText, and basis-64 when meta is shown", () => {
    const { rerender } = renderWithIntl(<PageHeader title="งานคลัง" />, {
      preserveProviders: true,
    });
    const titleBlock = () =>
      screen.getByRole("heading", { level: 1 }).parentElement!.parentElement!;
    expect(titleBlock()).toHaveClass("basis-40");

    rerender(<PageHeader title="งานคลัง" helpText="" />);
    expect(titleBlock()).toHaveClass("basis-40");
    expect(
      screen.queryByRole("button", { name: "เกี่ยวกับหน้านี้" }),
    ).not.toBeInTheDocument();

    rerender(<PageHeader title="งานคลัง" helpText="สรุปรายการทั้งหมด" />);
    expect(titleBlock()).toHaveClass("basis-56");
    expect(screen.queryByText("สรุปรายการทั้งหมด")).not.toBeInTheDocument();

    rerender(<PageHeader title="งานคลัง" meta={<span>PO-001</span>} />);
    expect(titleBlock()).toHaveClass("basis-64");
  });
});

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
