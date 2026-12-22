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
    const next = vi.fn();
    const props = { ...base, canPrevious: true, onNext: next };
    const view = render(<PaginationFooter {...props} />);
    act(() => button("Next").focus());
    view.rerender(<PaginationFooter {...props} disabled />);
    expect(button("Next")).toHaveFocus();
    expect(button("Next")).not.toBeDisabled();
    expect(button("Next")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button("Next"));
    expect(next).not.toHaveBeenCalled();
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
    // First unmounts at once; focus waits on the status while page 1 loads.
    view.rerender(<PaginationFooter {...props} loading testIdPrefix="list" />);
    expect(screen.getByTestId("list-pager-status")).toHaveFocus();
    view.rerender(<PaginationFooter {...props} testIdPrefix="list" />);
    expect(screen.getByTestId("list-next")).toHaveFocus();
  });

  it("keeps focus on the status when First returns to a single page", () => {
    const props = { ...base, canPrevious: false, canNext: false };
    const view = render(
      <PaginationFooter
        {...props}
        status="Page 8"
        first={{ label: "First page", onClick: () => {} }}
        testIdPrefix="list"
      />,
    );
    act(() => screen.getByTestId("list-first").focus());
    fireEvent.click(screen.getByTestId("list-first"));
    view.rerender(<PaginationFooter {...props} testIdPrefix="list" />);
    expect(screen.getByTestId("list-pager-status")).toHaveFocus();
    expectFocusKept();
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
    // The first load of a list that may be a single page shows nothing.
    view.rerender(
      <PaginationFooter {...base} canNext={false} hideOnSinglePage loading />,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("keeps the pager of a longer list while the list reloads", () => {
    const view = render(<PaginationFooter {...base} hideOnSinglePage />);
    view.rerender(
      <PaginationFooter {...base} canNext={false} hideOnSinglePage loading />,
    );
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    view.rerender(
      <PaginationFooter {...base} canNext={false} hideOnSinglePage />,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("stays visible while a page the user asked for loads", () => {
    const props = { ...base, canPrevious: true, hideOnSinglePage: true };
    const view = render(<PaginationFooter {...props} />);
    act(() => button("Previous").focus());
    fireEvent.click(button("Previous"));
    // Back on page 1, the next cursor is not known until the page arrives.
    view.rerender(
      <PaginationFooter
        {...props}
        canPrevious={false}
        canNext={false}
        loading
      />,
    );
    expect(button("Previous")).toHaveFocus();
    view.rerender(<PaginationFooter {...props} canPrevious={false} />);
    expect(button("Next")).toHaveFocus();
  });
});
