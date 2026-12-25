"use client";

import { Download, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Key, ReactNode } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import { downloadCsv, toCsv } from "@/lib/csv";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { SORTS, type StockView } from "./stockRows";
import { StockLoading } from "./StockLoading";

/** Rows before "Show more": who looks for one thing searches for it. */
const FIRST_ROWS = 20;

/** One of the lists, with its order and its file for Excel. */
export function StockList<Row>({
  view,
  rows,
  sort,
  onSort,
  clear,
  actions,
  csv,
  children,
}: {
  readonly view: StockView;
  readonly rows: readonly Row[];
  readonly sort: string;
  readonly onSort: (sort: string) => void;
  readonly clear: ReactNode;
  readonly actions?: ReactNode;
  readonly csv: (row: Row) => readonly (string | number)[];
  readonly children: ReactNode;
}) {
  const t = useTranslations("StockWork.stock");
  const { building, today, tell, board } = useDesk();
  const words = useWords();
  const save = () => {
    const file = `${t(`views.${view}`)} ${building.code} ${today}.csv`;
    downloadCsv(
      file,
      toCsv(
        HEADS[view].map((head) => t(`heads.${head}`)),
        rows.map(csv),
      ),
    );
    tell({ text: t("saved", { file }) });
  };
  if (board.stock.loading || board.unplacedLoading) return <StockLoading />;
  if (rows.length === 0)
    return (
      <EmptyState title={clear ? t("nothing") : t("none")} action={clear} />
    );
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <SelectControl
          size="compact"
          label={t("sort")}
          placeholder={t("sort")}
          emptyLabel={t("sort")}
          value={sort}
          options={SORTS[view].map((value) => ({
            value,
            label: t(`sorts.${value}`),
          }))}
          onValueChange={onSort}
          className="relative min-h-9 w-auto min-w-36 py-1 after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']"
        />
        <span className="text-xs text-muted tabular-nums">
          {words.number(rows.length)}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {clear}
          {actions}
          <IconButton
            variant="ghost"
            label={t("export")}
            // A file with half of the names in it is of no use to anybody.
            disabled={board.productsLoading}
            onClick={save}
          >
            <Download aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {children}
    </div>
  );
}

/** Rows of one line. */
export function StockRows<Row>({
  title,
  rows,
  keyOf,
  children,
}: {
  readonly title: string;
  readonly rows: readonly Row[];
  readonly keyOf: (row: Row) => Key;
  readonly children: (row: Row) => ReactNode;
}) {
  return (
    <div className="[--row-height:2.5rem]">
      <Group quiet title={title} items={rows} keyOf={keyOf} first={FIRST_ROWS}>
        {children}
      </Group>
    </div>
  );
}

/** Something to know about a row, as a small mark after its name. */
export function Sign({
  icon: Icon,
  said,
}: {
  readonly icon: LucideIcon;
  readonly said: string;
}) {
  return (
    <span title={said} className="ml-1.5 inline-block align-[-0.125em]">
      <Icon aria-hidden="true" className="size-3.5 text-warning" />
      <span className="sr-only">{said}</span>
    </span>
  );
}

const HEADS = {
  products: ["product", "pallets", "pieces", "spots", "waiting", "oldest"],
  lots: ["lot", "product", "pallets", "pieces", "bestBefore", "oldest"],
  spots: [
    "spot",
    "pallets",
    "room",
    "products",
    "pieces",
    "oldest",
    "condition",
    "closed",
  ],
} as const satisfies Record<StockView, readonly string[]>;
