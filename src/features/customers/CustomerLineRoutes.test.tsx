import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  address,
  closeDesk,
  grant,
  openAt,
  openDesk,
  show,
} from "@tests/fixtures/chat-desk";
import CustomerLinePage from "@/app/[locale]/(desktop)/master-data/customers/line/page";
import CustomerLineSettingsPage from "@/app/[locale]/(desktop)/master-data/customers/line/settings/page";

vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }));

const chats = "/en/master-data/customers/line";
const params = Promise.resolve({ locale: "en" });

beforeEach(openDesk);
afterEach(closeDesk);

it.each([
  ["chats", chats, "/en/master-data/customers", CustomerLinePage],
  ["settings", `${chats}/settings`, chats, CustomerLineSettingsPage],
])(
  "goes back from the LINE %s opened directly to the page above it",
  async (_page, path, parent, Page) => {
    grant("customerLine.groups.read");
    openAt("", undefined, path);
    show(await Page({ params }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });
    expect(address()).toBe(parent);
  },
);
