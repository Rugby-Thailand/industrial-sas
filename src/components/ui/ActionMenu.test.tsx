import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { expect, it, vi } from "vitest";
import { ActionMenu } from "./ActionMenu";

it("runs an action once the menu has closed and focus is back on its button", async () => {
  const user = userEvent.setup();
  const trigger = <button type="button">Options</button>;
  let focused: Element | null = null;
  const rename = vi.fn(() => {
    focused = document.activeElement;
  });
  const remove = vi.fn();
  const { container } = render(
    <ActionMenu
      actions={[
        { id: "rename", label: "Rename", onSelect: rename },
        {
          id: "remove",
          label: "Remove",
          tone: "destructive",
          onSelect: remove,
        },
      ]}
    >
      {trigger}
    </ActionMenu>,
  );
  const button = screen.getByRole("button", { name: "Options" });
  await user.click(button);
  expect(screen.getAllByRole("menuitem")).toHaveLength(2);
  await user.click(screen.getByRole("menuitem", { name: "Rename" }));
  await waitFor(() => expect(rename).toHaveBeenCalledOnce());
  expect(focused).toBe(button);
  expect(remove).not.toHaveBeenCalled();
  expect(screen.queryByRole("menu")).toBeNull();
  expect(await axe(container)).toHaveNoViolations();

  await user.click(button);
  await user.keyboard("{Escape}");
  expect(rename).toHaveBeenCalledOnce();
});

it("shows nothing without actions", () => {
  render(
    <ActionMenu actions={[]}>
      <button type="button">Options</button>
    </ActionMenu>,
  );
  expect(screen.queryByRole("button")).toBeNull();
});
