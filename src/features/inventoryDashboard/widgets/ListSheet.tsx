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

const FollowContext = createContext<Follow | null>(null);
/** Where `RowLink`s leave through their sheet's handoff (`useLeavingSheet`). */
export const RowLinks = FollowContext.Provider;

/**
 * A sheet whose rows may leave by a link: give the sheet `completionRef`,
 * call `closeFocus` first in its `onCloseAutoFocus`, and wrap its content in
 * `<RowLinks value={follow}>`. A plain click then gives back the sheet's
 * history entry before the page opens, so Back from that page returns to
 * the dashboard, not to the sheet; new-tab clicks stay native.
 */
export function useLeavingSheet(close: () => void) {
  const router = useRouter();
  const completionRef = useRef<SheetCompletionHandle | null>(null);
  const { handOff, closeFocus } = useSheetHandoff(completionRef, close);
  const follow: Follow = (href) => (event) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    handOff(() => router.push(href));
  };
  return { completionRef, closeFocus, follow };
}

/** A link out of a row; inside `RowLinks` it leaves through the sheet. */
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
    <Link
      href={href}
      prefetch={false}
      onClick={follow?.(href)}
      className={className}
    >
      {children}
    </Link>
  );
}

/**
 * "See all (n)" under a card's rows: `children` in the shared Back-aware
 * bottom sheet, titled with the card's title. Back closes the sheet before
 * it leaves the page; a row that leaves (`RowLink`) first gives back the
 * sheet's history entry. `figure` is null for a total the card can't count.
 * The card owns `open`, so it can keep the sheet while its list changes.
 */
export function SeeAll({
  figure,
  open,
  onOpenChange,
  children,
}: {
  /** "14", "2,000+", or null. */
  readonly figure: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("InventoryDashboard.list");
  const title = useCardTitle();
  const { completionRef, closeFocus, follow } = useLeavingSheet(() =>
    onOpenChange(false),
  );
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      completionRef={completionRef}
    >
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
            <RowLinks value={follow}>{children}</RowLinks>
          </ChartViewScope>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Draws a run of rows the same way in the card and on each page of the
 * sheet; `all` is the whole list (a chart's scale, so pages compare).
 */
type DrawRows<Row> = (page: readonly Row[], all: readonly Row[]) => ReactNode;

/**
 * A card's first five rows, then "See all (n)": every row in the sheet, ten
 * to a page (local state, never in the link). An open sheet stays while its
 * list changes, even down to five rows.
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
  readonly children: DrawRows<Row>;
}) {
  const count = useCountText();
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(rows.slice(0, CARD_ROWS), rows)}
      {rows.length > CARD_ROWS || open ? (
        <SeeAll
          figure={count.figure({ count: rows.length, capped })}
          open={open}
          onOpenChange={setOpen}
        >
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
  readonly children: DrawRows<Row>;
}) {
  const title = useCardTitle();
  const [chosen, setPage] = useState(1);
  // A live list that shrinks keeps the reader on its last page.
  const page = Math.min(
    chosen,
    Math.max(1, Math.ceil(rows.length / PAGE_SIZE)),
  );
  return (
    <>
      {children(rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), rows)}
      {note}
      <LocalPagination
        page={page}
        pageSize={PAGE_SIZE}
        count={rows.length}
        onPrevious={() => setPage(page - 1)}
        onNext={() => setPage(page + 1)}
        label={title}
        hideOnSinglePage
      />
    </>
  );
}
