/** What is written into the address while the real guard moves in the history. */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => window.location.pathname.slice(3),
  useRouter: () => ({
    push() {},
    replace() {},
    back: () => window.history.back(),
  }),
}));

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { isGuardTraversal } from "@/lib/navigationGuard";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { trackAppHistory } from "./appHistory";
import { updatePageAddress } from "./pageAddress";

const LOAD = "/en/storage-map/load";
let stop = () => {};
/** A save that ends when somebody taps. */
function Page() {
  const [saving, setSaving] = useState(true);
  usePendingGuard(saving);
  useBrowserQuery();
  return <button onClick={() => setSaving(false)}>Saved</button>;
}
const saved = () => fireEvent.click(screen.getByText("Saved"));
const settled = () => act(() => new Promise((done) => setTimeout(done, 60)));
const set = (key: string, value: string) => (query: URLSearchParams) =>
  query.set(key, value);
const at = () => window.location.pathname + window.location.search;

beforeEach(async () => {
  window.history.replaceState({ appNavigationIndex: 0 }, "", "/en/before");
  stop = trackAppHistory();
  window.history.pushState({}, "", LOAD);
  renderWithIntl(
    <NavigationGuardProvider>
      <Page />
    </NavigationGuardProvider>,
    { locale: "en", workspace: false },
  );
  await settled();
});
afterEach(async () => {
  cleanup();
  await settled();
  stop();
});

it("is there after a save, in the order in which it came", async () => {
  saved();
  expect(isGuardTraversal()).toBe(true);
  updatePageAddress(set("truck", "a"));
  updatePageAddress(set("truck", "b"));
  updatePageAddress(set("spot", "1"));
  await settled();
  expect(at()).toBe(`${LOAD}?truck=b&spot=1`);
});

it("is there after a Back over two pages that the save held", async () => {
  // While the guard returns to the page, the browser is on another one.
  window.history.go(-2);
  await vi.waitUntil(isGuardTraversal, { interval: 1 });
  updatePageAddress(set("truck", "a"));
  await settled();
  expect(at()).toBe(`${LOAD}?truck=a`);
});

it("does not come into a later visit when the page goes at that moment", async () => {
  saved();
  expect(isGuardTraversal()).toBe(true);
  updatePageAddress(set("truck", "a"));
  cleanup();
  await settled();
  window.history.pushState({}, "", "/en/floor");
  window.history.pushState({}, "", `${LOAD}?truck=b`);
  updatePageAddress(set("spot", "1"));
  expect(at()).toBe(`${LOAD}?truck=b&spot=1`);
});
