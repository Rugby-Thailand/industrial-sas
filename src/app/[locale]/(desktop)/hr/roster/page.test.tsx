import { expect, it, vi } from "vitest";

import Page from "./page";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

it.each([
  [{}, "/th/hr/shifts"],
  [
    { site: "w1", q: "สมชาย", keep: ["1", "2"], empty: undefined },
    `/th/hr/shifts?site=w1&q=${encodeURIComponent("สมชาย")}&keep=1&keep=2`,
  ],
])(
  "an old roster link opens the week with its query",
  async (query, target) => {
    await Page({
      params: Promise.resolve({ locale: "th" }),
      searchParams: Promise.resolve(query),
    });
    expect(redirect).toHaveBeenLastCalledWith(target);
  },
);
