"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { LocalPagination } from "@/components/system/LocalPagination";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  useSheetHandoff,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { Link, useRouter } from "@/i18n/navigation";
import { ChartViewScope } from "./charts";
import { useCardTitle, useCountText } from "./parts";

/** Rows a card lists before "See all". */
export const CARD_ROWS = 5;
/** Rows on one page of the sheet. */
const PAGE_SIZE = 10;

type Follow = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => void;

/** A plain click leaves through `leave`; new-tab clicks stay native. */
export const followWith =
  (leave: (href: string) => void): Follow =>
  (href) =>
  (event) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    leave(href);
  };

const FollowContext = createContext<Follow | null>(null);

/**
 * A link out of a list row. In the list sheet it first gives back the
 * sheet's history entry, so Back from the page it opens returns to the
 * dashboard, not to the sheet.
 */
export function RowLink({
  href,
  className,
  children,
}: {
  readonly href: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const follow = useContext(FollowContext);
  return (
    <Link href={href} onClick={follow?.(href)} className={className}>
      {children}
    </Link>
  );
}

/**
 * "See all (n)" under a card's rows: `children` in the shared Back-aware
 * bottom sheet, titled with the card's title. Back closes the sheet before
 * it leaves the page; a row that leaves (`RowLink`) first gives back the
 * sheet's history entry. `figure` is null for a total the card can't count.
 */
export function SeeAll({
  figure,
  children,
}: {
  /** "14", "2,000+", or null. */
  readonly figure: string | null;
  readonly children: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.list");
  const title = useCardTitle();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const completion = useRef<SheetCompletionHandle | null>(null);
  const { handOff, closeFocus } = useSheetHandoff(completion, () =>
    setOpen(false),
  );
  const follow = followWith((href) => handOff(() => router.push(href)));
  return (
    <Sheet open={open} onOpenChange={setOpen} completionRef={completion}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          aria-label={
            figure === null
              ? t("seeAllUncountedLabel", { title })
              : t("seeAllLabel", { figure, title })
          }
          className="mt-1 w-full text-link"
        >
          {figure === null ? t("seeAllUncounted") : t("seeAll", { figure })}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        // Centred and at most 85% tall; its list scrolls under the title.
        className="mx-auto max-h-[85dvh] max-w-2xl gap-0 rounded-t-2xl"
        closeLabel={t("close")}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          closeFocus(event);
        }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {/* The card's Chart / Table switch is behind this sheet: draw our own. */}
          <ChartViewScope value={null}>
            <FollowContext.Provider value={follow}>
              {children}
            </FollowContext.Provider>
          </ChartViewScope>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * A card's first five rows, then "See all (n)": every row in the sheet, ten
 * to a page (local state, never in the link). `children` draws a run of
 * rows, the same way in the card and on each page.
 */
export function TopRows<Row>({
  rows,
  capped = false,
  note,
  children,
}: {
  readonly rows: readonly Row[];
  /** The read left rows out: the count says "50+", and `note` says how many. */
  readonly capped?: boolean;
  /** Under the sheet's rows: what the list leaves out. */
  readonly note?: ReactNode;
  readonly children: (rows: readonly Row[]) => ReactNode;
}) {
  const count = useCountText();
  return (
    <>
      {children(rows.slice(0, CARD_ROWS))}
      {rows.length > CARD_ROWS ? (
        <SeeAll figure={count.figure({ count: rows.length, capped })}>
          <PagedRows rows={rows} note={note}>
            {children}
          </PagedRows>
        </SeeAll>
      ) : null}
    </>
  );
}

function PagedRows<Row>({
  rows,
  note,
  children,
}: {
  readonly rows: readonly Row[];
  readonly note?: ReactNode;
  readonly children: (rows: readonly Row[]) => ReactNode;
}) {
  const [chosen, setPage] = useState(1);
  // A live list that shrinks keeps the reader on its last page.
  const page = Math.min(
    chosen,
    Math.max(1, Math.ceil(rows.length / PAGE_SIZE)),
  );
  return (
    <>
      {children(rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE))}
      {note}
      <LocalPagination
        page={page}
        pageSize={PAGE_SIZE}
        count={rows.length}
        onPrevious={() => setPage(page - 1)}
        onNext={() => setPage(page + 1)}
        hideOnSinglePage
      />
    </>
  );
}
