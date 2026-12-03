import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  Destination,
  route,
  settleDestination,
} from "@tests/fixtures/desktop-shell-navigation";
import { DesktopShell } from "./DesktopShell";
import { renderWithIntl } from "@tests/fixtures/intl-render";

const searchChunk = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release, requested: vi.fn() };
});

vi.mock("./search/SearchResults", async (importOriginal) => {
  searchChunk.requested();
  await searchChunk.gate;
  return importOriginal();
});

it("keeps search typing, Back and focus live while the results chunk is pending", async () => {
  const origin = "/en/finished-goods/scan?location=wh-1#scanner";
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  expect(searchChunk.requested).not.toHaveBeenCalled();

  const trigger = screen.getByTestId("header-search");
  fireEvent.click(trigger);
  const input = screen.getByRole("combobox", { name: "Search" });
  await waitFor(() => expect(input).toHaveFocus());
  await waitFor(() => expect(searchChunk.requested).toHaveBeenCalledOnce());
  fireEvent.change(input, { target: { value: "discarded" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("");
  fireEvent.change(input, { target: { value: "discarded again" } });

  act(() => window.history.back());
  await waitFor(() => expect(input).not.toBeInTheDocument());
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(window.location.href.endsWith(origin)).toBe(true);
  act(() => window.history.forward());
  const restoredInput = await screen.findByRole("combobox", { name: "Search" });
  expect(restoredInput).toHaveValue("");
  fireEvent.click(screen.getByTestId("global-search-close"));
  await waitFor(() => expect(restoredInput).not.toBeInTheDocument());

  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const reopened = screen.getByRole("combobox", { name: "Search" });
  expect(reopened).toHaveValue("");
  fireEvent.change(reopened, { target: { value: "Today" } });
  fireEvent.keyDown(reopened, { key: "Enter" });
  expect(route.push).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

  searchChunk.release();
  const option = await screen.findByRole("option", { name: "Today" });
  expect(reopened).toHaveFocus();
  expect(reopened).toHaveValue("Today");
  expect(reopened).toHaveAttribute("aria-activedescendant", option.id);
  fireEvent.keyDown(reopened, { key: "Enter" });
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
});
