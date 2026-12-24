import { describe, expect, it } from "vitest";
import { DESK_PAGES, HOME, readPage, writePage } from "./pages";

describe("panel pages in the address", () => {
  it("reads back what it wrote and leaves other fields alone", () => {
    const query = new URLSearchParams("building=b1&floor=F1");
    writePage(query, { at: "stock", tab: "lots" });
    expect(query.toString()).toBe("building=b1&floor=F1&at=stock&tab=lots");
    expect(readPage(query)).toEqual({ at: "stock", tab: "lots" });
    writePage(query, { at: "spot", id: "L1" });
    expect(readPage(query)).toEqual({ at: "spot", id: "L1" });
    writePage(query, HOME);
    expect(query.toString()).toBe("building=b1&floor=F1");
  });

  it("opens the first tab for an unknown page", () => {
    expect(readPage(new URLSearchParams("at=editor&id=1"))).toBe(HOME);
  });

  it("gives every page to one part", () => {
    const names = Object.values(DESK_PAGES).flat();
    expect(new Set(names).size).toBe(names.length);
  });
});
