"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Suspense, useEffect, type ReactNode } from "react";
import { CountBadge } from "@/components/ui/CountBadge";
import { Skeleton } from "@/components/ui/skeleton";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { useDesk } from "./DeskContext";
import { DeskMessage } from "./DeskMessage";
import styles from "./DeskLayout.module.css";
import {
  DESK_PAGES,
  DESK_TABS,
  isTab,
  type DeskPage,
  type DeskTab,
} from "./pages";
import { useTabCounts } from "./useTabCounts";

const TABS_ID = "stock-desk";

const Work = dynamic(() =>
  import("../work/WorkPages").then((m) => m.WorkPages),
);
const Placing = dynamic(() =>
  import("../placing/PlacingPages").then((m) => m.PlacingPages),
);
const Trade = dynamic(() =>
  import("../trade/TradePages").then((m) => m.TradePages),
);
const Goods = dynamic(() =>
  import("../goods/GoodsPages").then((m) => m.GoodsPages),
);
const Counting = dynamic(() =>
  import("../counting/CountingPages").then((m) => m.CountingPages),
);
const Office = dynamic(() =>
  import("../office/OfficePages").then((m) => m.OfficePages),
);

/** The rest comes while nobody waits for it, so each page opens at once. */
const REST_MS = 2_000;
const loadRest = () =>
  Promise.allSettled([
    import("../work/WorkPages"),
    import("../placing/PlacingPages"),
    import("../trade/TradePages"),
    import("../goods/GoodsPages"),
    import("../counting/CountingPages"),
    import("../office/OfficePages"),
  ]);

const includes = <T extends string>(
  names: readonly T[],
  name: string,
): name is T => (names as readonly string[]).includes(name);

function OpenPage({ page }: { readonly page: DeskPage }): ReactNode {
  const { at } = page;
  // Another record starts its page anew.
  const key = `${at}/${page.id ?? ""}`;
  if (includes(DESK_PAGES.placing, at))
    return <Placing key={key} page={{ ...page, at }} />;
  if (includes(DESK_PAGES.trade, at))
    return <Trade key={key} page={{ ...page, at }} />;
  if (includes(DESK_PAGES.goods, at))
    return <Goods key={key} page={{ ...page, at }} />;
  if (includes(DESK_PAGES.counting, at))
    return <Counting key={key} page={{ ...page, at }} />;
  if (includes(DESK_PAGES.office, at))
    return <Office key={key} page={{ ...page, at }} />;
  return <Work key={key} page={{ ...page, at }} />;
}

/** A page whose code is still on its way. The map stays as it is. */
function PageLoading() {
  const t = useTranslations("StockMap");
  return (
    <div role="status" className="space-y-3 p-3">
      <span className="sr-only">{t("pageLoading")}</span>
      <Skeleton className="h-5 w-2/5" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

/** The five tabs. On their own, so a number that changes draws only them. */
function DeskTabs({ tab }: { readonly tab: DeskTab }) {
  const t = useTranslations("StockMap");
  const { open } = useDesk();
  const counts = useTabCounts();
  return (
    <div className="@container shrink-0">
      <TabList
        id={TABS_ID}
        label={t("work")}
        low
        onePanel
        value={tab}
        onValueChange={(at) => open({ at })}
        tabs={DESK_TABS.map((value) => {
          const count = counts[value];
          return {
            value,
            label: t(`tabs.${value}`),
            ...(count ? { badge: <CountBadge count={count} /> } : {}),
          };
        })}
        // Five tabs have to fit beside each other on a small phone too.
        className="px-1 @max-[24rem]:justify-between @max-[24rem]:gap-0 @max-[24rem]:[&>[role=tab]]:gap-1 @max-[24rem]:[&>[role=tab]]:px-1.5 @max-[24rem]:[&>[role=tab]]:text-[0.8125rem]"
      />
    </div>
  );
}

/** The work beside the map: a tab, or the page somebody opened. */
export function DeskPanel() {
  const t = useTranslations("StockMap");
  const { page, board } = useDesk();
  const tab = isTab(page) ? (page.at as DeskTab) : null;
  useEffect(() => {
    const timer = setTimeout(() => void loadRest(), REST_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section aria-label={t("work")} data-desk-panel="" className={styles.panel}>
      {tab ? <DeskTabs tab={tab} /> : null}
      <div
        className="flex min-h-0 flex-1 flex-col"
        {...(tab ? tabPanelProps(TABS_ID, tab, { shared: true }) : {})}
      >
        {/* Every list and total here would be too short without a word. */}
        {board.unplaced.truncated ? (
          <p className="shrink-0 border-b border-border px-3 py-1.5 text-xs leading-4 text-warning">
            {t("tooManyWaiting")}
          </p>
        ) : null}
        <Suspense fallback={<PageLoading />}>
          <OpenPage page={page} />
        </Suspense>
      </div>
      <DeskMessage />
    </section>
  );
}
