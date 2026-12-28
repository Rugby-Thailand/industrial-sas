// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackAppHistory } from "./appHistory";
import { appHistoryIndex } from "./appHistoryMarkers";
import { updateBrowserQuery } from "./history";
import { inPageAddress, updatePageAddress } from "./pageAddress";

let stop = () => {};
beforeEach(() => {
  history.replaceState({ appNavigationIndex: 0 }, "", "/list");
  stop = trackAppHistory();
  updateBrowserQuery((query) => query.set("open", "1"), { mode: "push" });
});
afterEach(() => stop());

/** Something that lies over the page, with an entry of its own. */
const cover = (key: string) =>
  updateBrowserQuery((query) => query.set(key, "1"), {
    mode: "push",
    metadata: {
      [`${key}Origin`]: "over",
      [`${key}OriginIndex`]: appHistoryIndex(),
      [`${key}Entry`]: "1:1",
    },
  });
const back = () =>
  new Promise<void>((resolve) => {
    window.addEventListener("popstate", () => resolve(), { once: true });
    history.back();
  });
const truck = (id: string | null) => (query: URLSearchParams) => {
  if (id === null) query.delete("truck");
  else query.set("truck", id);
};

it("writes into the address as always when nothing lies over the page", async () => {
  updatePageAddress(truck("a"));
  expect(location.search).toBe("?open=1&truck=a");
  updatePageAddress(truck("b"), "push");
  expect(location.search).toBe("?open=1&truck=b");
  await back();
  expect(location.search).toBe("?open=1&truck=a");
});

it("keeps what was opened under the camera, and forgets it after that", async () => {
  cover("camera");
  updatePageAddress(truck("a"));
  updatePageAddress(truck("b"));
  expect(location.search).toBe("?open=1&camera=1&truck=b");
  await back();
  expect(location.search).toBe("?open=1&truck=b");
  // The page before it is another one, and stays as it was.
  await back();
  expect(location.pathname + location.search).toBe("/list");
});

it("writes it below everything that lies over the page", async () => {
  updatePageAddress(truck("a"));
  cover("camera");
  cover("asked");
  updatePageAddress(truck(null));
  await back();
  expect(location.search).toBe("?open=1&camera=1");
  await back();
  expect(location.search).toBe("?open=1");
});

it("does not bring back what was opened after the camera was closed", async () => {
  cover("camera");
  updatePageAddress(truck("a"));
  await back();
  updatePageAddress(truck("b"));
  cover("camera");
  await back();
  expect(location.search).toBe("?open=1&truck=b");
});

it("opens another view in place of what lies over this one", async () => {
  updatePageAddress(truck("a"));
  cover("camera");
  const pushed = vi.spyOn(history, "pushState");
  updatePageAddress(truck("b"), "push");
  expect(pushed).not.toHaveBeenCalled();
  expect(location.search).toBe("?open=1&truck=b");
  expect(history.state).toMatchObject({ cameraOrigin: undefined });
  await back();
  expect(location.search).toBe("?open=1&truck=a");
});

it("leads back to what was opened under a question, from the view after it", async () => {
  cover("asked");
  updatePageAddress(truck("a"));
  updatePageAddress(truck(null), "push");
  expect(location.search).toBe("?open=1");
  // Something is opened under the camera there as well.
  cover("camera");
  updatePageAddress(truck("b"));
  await back();
  expect(location.search).toBe("?open=1&truck=b");
  await back();
  expect(location.search).toBe("?open=1&truck=a");
  await back();
  expect(location.pathname).toBe("/list");
});

describe("a page that was left while something lay over it", () => {
  const link = (url: string) => history.pushState({}, "", url);
  beforeEach(() => {
    cover("asked");
    updatePageAddress(truck("a"));
    link("/floor");
    link("/list?open=1&truck=b");
  });

  it("changes nothing of a later visit", async () => {
    cover("camera");
    await back();
    expect(location.search).toBe("?open=1&truck=b");
    link("/floor");
    await back();
    expect(location.search).toBe("?open=1&truck=b");
  });

  it("still has what was opened when Back returns to it", async () => {
    await back();
    expect(location.pathname).toBe("/floor");
    await back();
    expect(location.search).toBe("?open=1&asked=1&truck=a");
    await back();
    expect(location.search).toBe("?open=1&truck=a");
  });
});

it("reads what the address says now", () => {
  updatePageAddress(truck("a"));
  expect(inPageAddress("truck")).toBe("a");
  expect(inPageAddress("job")).toBeNull();
});
