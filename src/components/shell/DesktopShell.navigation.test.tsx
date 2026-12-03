import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  Destination,
  route,
  settleDestination,
} from "@tests/fixtures/desktop-shell-navigation";
import { DesktopShell } from "./DesktopShell";
import { renderWithIntl } from "@tests/fixtures/intl-render";

function todayLink(container: HTMLElement) {
  const queries = within(container);
  if (!queries.queryByRole("link", { name: /Today/ }))
    fireEvent.click(queries.getByRole("button", { name: "Attendance" }));
  return queries.getByRole("link", { name: /Today/ });
}

it("mobile sidebar navigation reaches its destination after consuming the drawer history entry", async () => {
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  fireEvent.click(todayLink(drawer));
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  expect(screen.getByRole("heading", { name: "/en/hr/today" })).toBeVisible();
  expect(
    screen.queryByRole("dialog", { name: "Primary navigation" }),
  ).not.toBeInTheDocument();

  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(
    screen.queryByRole("dialog", { name: "Primary navigation" }),
  ).not.toBeInTheDocument();
});

it("mobile Purchasing links select the new queue and Back and Forward restore the queue and locale", async () => {
  route.locale = "th";
  route.purchasing = ["procurement.request.own", "procurement.sourcing.manage"];
  const origin = "/th/purchasing?view=mine#requests";
  window.history.replaceState(
    { __NA: true, appNavigationIndex: 0 },
    "",
    origin,
  );
  const shell = (
    <DesktopShell>
      <Destination />
    </DesktopShell>
  );
  const tray = () =>
    screen.findByRole("dialog", { name: "Primary navigation" });
  const path = () =>
    window.location.pathname + window.location.search + window.location.hash;
  const first = renderWithIntl(shell, { locale: "en" });
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await tray();
  expect(
    within(drawer).getByRole("link", { name: "My requests (PR)" }),
  ).toHaveAttribute("aria-current", "page");
  fireEvent.click(
    within(drawer).getByRole("link", { name: "Purchase orders (PO)" }),
  );
  await settleDestination();
  expect(path()).toBe("/th/purchasing?view=orders");
  expect(screen.queryByRole("dialog")).toBeNull();
  first.unmount();
  renderWithIntl(shell, { locale: "en" });
  act(() => window.history.back());
  await waitFor(() => expect(path()).toBe(origin));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => window.history.forward());
  await waitFor(() => expect(path()).toBe("/th/purchasing?view=orders"));
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(
    within(await tray()).getByRole("link", { name: "Purchase orders (PO)" }),
  ).toHaveAttribute("aria-current", "page");
});

it.each([
  ["/finished-goods/scan/records", "en"],
  ["/master-data/storage-layouts", "en"],
  ["/finished-goods/scan/records", "th"],
  ["/master-data/storage-layouts", "th"],
] as const)(
  "mobile sidebar reaches %s in %s and Back/Forward preserve the source query and hash",
  async (destination, locale) => {
    route.locale = locale;
    const origin = `/${locale}/finished-goods/scan?location=wh-1&tag=a&tag=b#scanner`;
    window.history.replaceState(
      { __NA: true, appNavigationIndex: 0 },
      "",
      origin,
    );
    renderWithIntl(
      <DesktopShell>
        <Destination />
      </DesktopShell>,
      { locale },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: locale === "en" ? "Open menu" : "เปิดเมนู",
      }),
    );
    const drawer = await screen.findByRole("dialog");
    const link = within(drawer)
      .getAllByRole("link")
      .find(
        (candidate) =>
          candidate.getAttribute("href") === `/${locale}${destination}`,
      );
    expect(link).toBeDefined();
    fireEvent.click(link!);
    await settleDestination();
    expect(window.location.pathname).toBe(`/${locale}${destination}`);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(origin),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => window.history.forward());
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/${locale}${destination}`),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  },
);

it.each(["orgId", "userId"] as const)(
  "cancels a mobile Home selection when Clerk %s changes during drawer Back",
  async (field) => {
    route.aiUsageOnly = true;
    const shell = () => (
      <DesktopShell>
        <Destination />
      </DesktopShell>
    );
    const view = renderWithIntl(shell(), {
      locale: "en",
      preserveProviders: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = await screen.findByRole("dialog", {
      name: "Primary navigation",
    });
    const back = vi
      .spyOn(window.history, "back")
      .mockImplementationOnce(() => {});
    try {
      fireEvent.click(within(drawer).getByRole("link", { name: "Home" }));
      expect(back).toHaveBeenCalledOnce();
      route.auth[field] = "switched";
      view.rerender(shell());
    } finally {
      back.mockRestore();
      act(() => window.history.back());
    }
    await waitFor(() => expect(drawer).not.toBeInTheDocument());
    expect(route.push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/en/finished-goods/scan");
  },
);

it("mobile sidebar keeps the draft after cancelling and reaches the chosen destination after discarding", async () => {
  renderWithIntl(
    <DesktopShell>
      <Destination dirty />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  let drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  fireEvent.click(todayLink(drawer));
  expect(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(route.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByLabelText("Scan note")).toHaveValue("Keep this scan note");
  expect(window.location.pathname).toBe("/en/finished-goods/scan");
  drawer = await screen.findByRole("dialog", { name: "Primary navigation" });
  fireEvent.click(todayLink(drawer));
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard changes" }),
  );
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("mobile sidebar cannot leave while a scan write is pending", async () => {
  const view = renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en", preserveProviders: true },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  view.rerender(
    <DesktopShell>
      <Destination pending />
    </DesktopShell>,
  );
  fireEvent.click(todayLink(drawer));
  expect(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();
  expect(route.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(window.location.pathname).toBe("/en/finished-goods/scan");
  expect(
    screen.getByRole("dialog", { name: "Primary navigation" }),
  ).toBeVisible();
});

it.each(["native Back", "Escape", "Close"])(
  "mobile drawer %s consumes its entry before the next Back leaves the scan page",
  async (close) => {
    const previous = "/en/hr/profile?section=personal#contact";
    window.history.replaceState(
      { __NA: true, appNavigationIndex: 0 },
      "",
      previous,
    );
    window.history.pushState(
      { __NA: true, appNavigationIndex: 1 },
      "",
      "/en/finished-goods/scan?location=wh-1#scanner",
    );
    renderWithIntl(
      <DesktopShell>
        <Destination />
      </DesktopShell>,
      { locale: "en" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = await screen.findByRole("dialog", {
      name: "Primary navigation",
    });
    if (close === "native Back") act(() => window.history.back());
    else if (close === "Escape") fireEvent.keyDown(drawer, { key: "Escape" });
    else
      fireEvent.click(
        within(drawer).getAllByRole("button", { name: "Close menu" })[0]!,
      );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(window.location.search).toBe("?location=wh-1"));
    act(() => window.history.back());
    await waitFor(() =>
      expect(
        window.location.pathname +
          window.location.search +
          window.location.hash,
      ).toBe(previous),
    );
  },
);

it.each(["metaKey", "ctrlKey", "shiftKey", "altKey"])(
  "mobile sidebar preserves browser %s clicks without closing the drawer",
  async (modifier) => {
    renderWithIntl(
      <DesktopShell>
        <Destination />
      </DesktopShell>,
      { locale: "en" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = await screen.findByRole("dialog", {
      name: "Primary navigation",
    });
    const before = window.location.href;
    fireEvent.click(todayLink(drawer), {
      [modifier]: true,
    });
    expect(route.push).not.toHaveBeenCalled();
    expect(drawer).toBeVisible();
    expect(window.location.href).toBe(before);
  },
);

it("mobile same-page menu selection consumes the drawer and the next Back returns to the earlier route", async () => {
  const previous = "/en/hr/profile?tab=personal#details";
  window.history.replaceState(
    { __NA: true, appNavigationIndex: 0 },
    "",
    previous,
  );
  window.history.pushState(
    { __NA: true, appNavigationIndex: 1 },
    "",
    "/en/finished-goods/scan",
  );
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  const currentPage = within(drawer)
    .getAllByRole("link")
    .find((link) => link.getAttribute("href") === "/en/finished-goods/scan");
  expect(currentPage).toBeDefined();
  fireEvent.click(currentPage!);
  await settleDestination();
  expect(window.location.pathname + window.location.search).toBe(
    "/en/finished-goods/scan",
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(previous),
  );
});

it("remounting the mobile shell after navigation does not revive the consumed drawer on Back", async () => {
  const view = renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  fireEvent.click(todayLink(drawer));
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  view.unmount();
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("desktop sidebar navigation reaches its destination without creating a foreground entry", async () => {
  route.mobile = false;
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(todayLink(document.body));
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  expect(window.location.search).toBe("");
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

async function chooseTodayFromSearch(beforeChoose?: () => void) {
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  const input = await screen.findByRole("combobox", { name: "Search" });
  fireEvent.change(input, { target: { value: "Today" } });
  // The result itself, not the AI row that repeats the typed text.
  await screen.findByRole("option", { name: "Today" });
  beforeChoose?.();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Search" }), {
    key: "Enter",
  });
}

it("mobile Search result reaches its destination after consuming the dialog entry and Back restores the scan source", async () => {
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  await chooseTodayFromSearch();
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.forward());
  await waitFor(() => expect(window.location.pathname).toBe("/en/hr/today"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("mobile Search preserves a cancelled draft and consumes its dialog before the approved destination", async () => {
  renderWithIntl(
    <DesktopShell>
      <Destination dirty />
    </DesktopShell>,
    { locale: "en" },
  );
  await chooseTodayFromSearch();
  expect(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(route.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByLabelText("Scan note")).toHaveValue("Keep this scan note");
  expect(window.location.pathname).toBe("/en/finished-goods/scan");
  expect(
    screen.queryByRole("combobox", { name: "Search" }),
  ).not.toBeInTheDocument();
  await chooseTodayFromSearch();
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard changes" }),
  );
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("mobile Search cannot discard a pending scan write or leave its page", async () => {
  const view = renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en", preserveProviders: true },
  );
  await chooseTodayFromSearch(() =>
    view.rerender(
      <DesktopShell>
        <Destination pending />
      </DesktopShell>,
    ),
  );
  expect(
    await screen.findByRole("dialog", { name: "Discard changes?" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();
  expect(route.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(window.location.pathname).toBe("/en/finished-goods/scan");
  expect(
    screen.queryByRole("combobox", { name: "Search" }),
  ).toBeInTheDocument();
});

it("mobile header Search closes on Back, returns focus to its button, and the next Back leaves the page", async () => {
  const previous = "/en/hr/profile?tab=personal#details";
  const origin = "/en/finished-goods/scan?location=wh-1#scanner";
  window.history.replaceState(
    { __NA: true, appNavigationIndex: 0 },
    "",
    previous,
  );
  window.history.pushState({ __NA: true, appNavigationIndex: 1 }, "", origin);
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  const search = within(screen.getByRole("banner")).getByRole("button", {
    name: "Search pages or employees",
  });
  fireEvent.click(search);
  const input = await screen.findByRole("combobox", { name: "Search" });
  await waitFor(() => expect(input).toHaveFocus());
  expect(
    [...new URLSearchParams(window.location.search).keys()].some((key) =>
      key.startsWith("overlay"),
    ),
  ).toBe(true);
  act(() => window.history.back());
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe(origin);
  await waitFor(() => expect(search).toHaveFocus());
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe(previous),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("mobile drawer Search waits for its native Back before opening the search dialog", async () => {
  renderWithIntl(
    <DesktopShell>
      <Destination />
    </DesktopShell>,
    { locale: "en" },
  );
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const drawer = await screen.findByRole("dialog", {
    name: "Primary navigation",
  });
  const before = window.location.href;
  const nativeBack = window.history.back.bind(window.history);
  const back = vi
    .spyOn(window.history, "back")
    .mockImplementationOnce(() => {});
  try {
    fireEvent.click(
      within(drawer).getByRole("button", {
        name: /^Search pages or employees/,
      }),
    );
    expect(back).toHaveBeenCalledOnce();
    // Close focus and animations may finish while the browser has not popped.
    await act(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull();
    expect(window.location.href).toBe(before);
  } finally {
    back.mockRestore();
    act(() => nativeBack());
  }
  const input = await screen.findByRole("combobox", { name: "Search" });
  expect(
    screen.queryByRole("dialog", { name: "Primary navigation" }),
  ).toBeNull();
  fireEvent.change(input, { target: { value: "Today" } });
  // The result itself, not the AI row that repeats the typed text.
  await screen.findByRole("option", { name: "Today" });
  fireEvent.keyDown(input, { key: "Enter" });
  await settleDestination();
  expect(window.location.pathname).toBe("/en/hr/today");
  act(() => window.history.back());
  await waitFor(() =>
    expect(
      window.location.pathname + window.location.search + window.location.hash,
    ).toBe("/en/finished-goods/scan?location=wh-1#scanner"),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("mobile drawer Search waits for its exit animation and keeps search input focus", async () => {
  const computedStyle = window.getComputedStyle;
  // Browser computed styles are live. Keep the real Radix Presence mounted
  // after logical close until its CSS exit animation explicitly ends.
  const styles = vi
    .spyOn(window, "getComputedStyle")
    .mockImplementation((node, pseudo) => {
      const style = computedStyle(node, pseudo);
      if (node.getAttribute("data-slot") !== "sidebar") return style;
      return new Proxy(style, {
        get(target, key) {
          if (key === "animationName")
            return node.getAttribute("data-state") === "closed"
              ? "drawer-exit"
              : "none";
          return Reflect.get(target, key);
        },
      });
    });
  try {
    renderWithIntl(
      <DesktopShell>
        <Destination />
      </DesktopShell>,
      { locale: "en" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const drawer = await screen.findByRole("dialog", {
      name: "Primary navigation",
    });
    const drawerKey = [
      ...new URLSearchParams(window.location.search).keys(),
    ].find((key) => key.startsWith("overlay"))!;
    fireEvent.click(
      within(drawer).getByRole("button", {
        name: /^Search pages or employees/,
      }),
    );
    await waitFor(() => expect(drawer).toHaveAttribute("data-state", "closed"));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).has(drawerKey)).toBe(
        false,
      ),
    );
    // History has settled, but the closing sheet still owns its focus scope.
    await act(async () => {
      await new Promise(requestAnimationFrame);
    });
    expect(screen.queryByRole("combobox", { name: "Search" })).toBeNull();
    const end = new Event("animationend", { bubbles: true });
    Object.defineProperty(end, "animationName", { value: "drawer-exit" });
    fireEvent(drawer, end);
    const input = await screen.findByRole("combobox", { name: "Search" });
    await waitFor(() => expect(input).toHaveFocus());
    expect(drawer).not.toBeInTheDocument();
  } finally {
    cleanup();
    styles.mockRestore();
  }
});
