import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { PaginationFooter } from "./PaginationFooter";

type Props = ComponentProps<typeof PaginationFooter>;
const base: Props = {
  label: "Pages",
  status: "Page 1",
  previousLabel: "Previous",
  nextLabel: "Next",
  canPrevious: false,
  canNext: true,
  onPrevious: () => {},
  onNext: () => {},
};
const button = (name: string) => screen.getByRole("button", { name });
const expectFocusKept = () =>
  expect(document.activeElement).not.toBe(document.body);

describe("PaginationFooter", () => {
  it("keeps cursor boundaries and loading from dispatching navigation or submitting forms", () => {
    const previous = vi.fn();
    const next = vi.fn();
    const submit = vi.fn();
    const props = {
      ...base,
      pageSizeControl: <span>Page size</span>,
      onPrevious: previous,
      onNext: next,
    };
    const view = render(
      <form onSubmit={submit}>
        <PaginationFooter {...props} />
      </form>,
    );
    fireEvent.click(button("Previous"));
    fireEvent.click(button("Next"));
    expect(previous).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    view.rerender(
      <form onSubmit={submit}>
        <PaginationFooter {...props} loading />
      </form>,
    );
    fireEvent.click(button("Next"));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on Next while a page loads and moves it to Previous at the last page", () => {
    const next = vi.fn();
    const view = render(<PaginationFooter {...base} onNext={next} />);
    act(() => button("Next").focus());
    fireEvent.click(button("Next"));
    expect(next).toHaveBeenCalledTimes(1);

    // Loading: the focused control stays focusable but unavailable.
    view.rerender(<PaginationFooter {...base} onNext={next} loading />);
    expect(button("Next")).toHaveFocus();
    expect(button("Next")).not.toBeDisabled();
    expect(button("Next")).toHaveAttribute("aria-disabled", "true");
    expect(button("Next")).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button("Next"));
    expect(next).toHaveBeenCalledTimes(1);
    // An unfocused unavailable control stays out of the tab order.
    expect(button("Previous")).toBeDisabled();

    // A middle page: focus stays where it was.
    view.rerender(
      <PaginationFooter {...base} onNext={next} canPrevious status="Page 2" />,
    );
    expect(button("Next")).toHaveFocus();
    expect(button("Next")).not.toHaveAttribute("aria-disabled");

    fireEvent.click(button("Next"));
    view.rerender(
      <PaginationFooter {...base} onNext={next} canPrevious loading />,
    );
    expect(button("Next")).toHaveFocus();

    // The last page: focus moves to Previous instead of the body.
    view.rerender(
      <PaginationFooter
        {...base}
        onNext={next}
        canPrevious
        canNext={false}
        status="Page 3"
      />,
    );
    expect(button("Previous")).toHaveFocus();
    expect(button("Next")).toBeDisabled();
    expectFocusKept();
  });

  it("moves focus to Next when Previous reaches the first page", () => {
    const props = { ...base, canPrevious: true, canNext: true };
    const view = render(<PaginationFooter {...props} />);
    act(() => button("Previous").focus());
    view.rerender(<PaginationFooter {...props} loading />);
    expect(button("Previous")).toHaveFocus();
    view.rerender(<PaginationFooter {...props} canPrevious={false} />);
    expect(button("Next")).toHaveFocus();
  });

  it("keeps the focused control when navigation is blocked", () => {
    const props = { ...base, canPrevious: true };
    const view = render(<PaginationFooter {...props} />);
    act(() => button("Next").focus());
    view.rerender(<PaginationFooter {...props} disabled />);
    expect(button("Next")).toHaveFocus();
    expect(button("Next")).toHaveAttribute("aria-disabled", "true");
    expect(button("Previous")).toBeDisabled();
    expectFocusKept();
  });

  it("returns focus to Next after First takes the list back to page 1", () => {
    const first = vi.fn();
    const props = { ...base, canPrevious: false, canNext: true };
    const view = render(
      <PaginationFooter
        {...props}
        status="Page 8"
        first={{ label: "First page", onClick: first }}
        testIdPrefix="list"
      />,
    );
    act(() => screen.getByTestId("list-first").focus());
    fireEvent.click(screen.getByTestId("list-first"));
    expect(first).toHaveBeenCalledTimes(1);
    view.rerender(<PaginationFooter {...props} loading testIdPrefix="list" />);
    view.rerender(<PaginationFooter {...props} testIdPrefix="list" />);
    expect(screen.getByTestId("list-next")).toHaveFocus();
  });

  it("announces the page through one live region and can hide a single page", () => {
    const view = render(
      <PaginationFooter {...base} testIdPrefix="list" status="Page 1" />,
    );
    const status = screen.getByTestId("list-pager-status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("Page 1");
    expect(
      view.container.querySelectorAll("[aria-live], [role=status]"),
    ).toEqual(expect.objectContaining({ length: 1 }));

    view.rerender(
      <PaginationFooter {...base} canNext={false} hideOnSinglePage />,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
    view.rerender(
      <PaginationFooter {...base} canNext={false} hideOnSinglePage loading />,
    );
    expect(screen.getByRole("navigation", { name: "Pages" })).toBeVisible();
  });
});
