import { DESK_PAGES, type DeskPage } from "./pages";

/** The code of the pages, by the part they belong to. */
export const PAGE_GROUPS = {
  work: () => import("../work/WorkPages"),
  placing: () => import("../placing/PlacingPages"),
  trade: () => import("../trade/TradePages"),
  goods: () => import("../goods/GoodsPages"),
  counting: () => import("../counting/CountingPages"),
  office: () => import("../office/OfficePages"),
};
type PageGroup = keyof typeof PAGE_GROUPS;
const GROUPS = Object.keys(PAGE_GROUPS) as readonly PageGroup[];

/** Which part a page belongs to. */
export const groupOf = ({ at }: Pick<DeskPage, "at">): PageGroup =>
  GROUPS.find((group) =>
    (DESK_PAGES[group] as readonly string[]).includes(at),
  ) ?? "work";

// A part that did not come is asked for again when its page opens.
export const loadGroup = (group: PageGroup) =>
  PAGE_GROUPS[group]().then(
    () => {},
    () => {},
  );
export const loadGroups = () => Promise.all(GROUPS.map(loadGroup));
