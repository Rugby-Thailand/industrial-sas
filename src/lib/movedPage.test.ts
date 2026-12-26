import { beforeEach, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirect(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/i18n/RouteMessages", () => ({ RouteMessages: () => null }));
vi.mock("@/features/hr/ReviewScreen", () => ({ HrReviewScreen: () => null }));

import LeavePage from "@/app/[locale]/(desktop)/hr/leave/page";
import LeaveReviewPage from "@/app/[locale]/(desktop)/hr/leave/review/page";
import ReviewPage from "@/app/[locale]/(desktop)/hr/review/page";
import type { MovedPage } from "./movedPage";

type Page = (props: MovedPage) => Promise<unknown>;
type Query = Awaited<MovedPage["searchParams"]>;
const open = (page: Page, query: Query, locale = "th") =>
  page({
    params: Promise.resolve({ locale }),
    searchParams: Promise.resolve(query),
  });

beforeEach(() => redirect.mockReset());

/** The browser keeps the hash of a redirected address by itself. */
it.each<[string, Page, Query, string]>([
  ["leave", LeavePage, {}, "/th/hr/requests?kind=leave"],
  [
    "leave",
    LeavePage,
    { from: "line" },
    "/th/hr/requests?from=line&kind=leave",
  ],
  ["leave review", LeaveReviewPage, {}, "/th/hr/approvals"],
  [
    "leave review",
    LeaveReviewPage,
    { site: "w1", x: ["1", "2"] },
    "/th/hr/approvals?site=w1&x=1&x=2",
  ],
  ["review", ReviewPage, {}, "/th/hr/team"],
  ["review", ReviewPage, { site: "w1" }, "/th/hr/team?site=w1"],
  [
    "review",
    ReviewPage,
    { tab: "CERTIFIED", q: "สม", site: "w1" },
    `/th/hr/team?${new URLSearchParams({ tab: "CERTIFIED", q: "สม", site: "w1", view: "days" })}`,
  ],
  [
    "review",
    ReviewPage,
    { from: "2026-10-01", to: "2026-10-09" },
    "/th/hr/team?from=2026-10-01&to=2026-10-09&view=days",
  ],
])(
  "sends the old %s list on with its query",
  async (_name, page, query, to) => {
    await expect(open(page, query)).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(to);
  },
);

it("keeps the reader's language", async () => {
  await expect(open(LeavePage, {}, "en")).rejects.toThrow("NEXT_REDIRECT");
  expect(redirect).toHaveBeenCalledWith("/en/hr/requests?kind=leave");
});

it("still opens one day of one person where messages link to it", async () => {
  await open(ReviewPage, { employee: "e1", date: "2026-10-08" });
  // A broken link says so there; it does not lead somewhere else unasked.
  await open(ReviewPage, { employee: "e1" });
  expect(redirect).not.toHaveBeenCalled();
});
