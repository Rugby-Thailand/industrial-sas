"use client";

import { useTranslations } from "next-intl";
import { PaginationFooter } from "./PaginationFooter";
import { LOCAL_PAGE_SIZES, PageSizeSelect } from "./PageSizeSelect";

/**
 * Numbered pages over a list already in memory. The caller owns the page
 * and size; the exact range is shown because the total is known.
 */
export function LocalPagination<Size extends number>({
  page,
  pageSize,
  count,
  onPrevious,
  onNext,
  pageSizes = LOCAL_PAGE_SIZES as readonly number[] as readonly Size[],
  onPageSizeChange,
  label,
  hideOnSinglePage = false,
  separated = false,
}: {
  /** 1-based page number. */
  readonly page: number;
  readonly pageSize: Size;
  /** Rows in the whole list. */
  readonly count: number;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  /** Choices for `onPageSizeChange`; defaults to `LOCAL_PAGE_SIZES`. */
  readonly pageSizes?: readonly Size[];
  /** Shows the size select; omit for a fixed size. */
  readonly onPageSizeChange?: (size: Size) => void;
  readonly label?: string;
  /** Render nothing when the whole list fits one page at the smallest size. */
  readonly hideOnSinglePage?: boolean;
  readonly separated?: boolean;
}) {
  const t = useTranslations("Pagination");
  const smallest = onPageSizeChange ? Math.min(...pageSizes) : pageSize;
  if (hideOnSinglePage && count <= smallest) return null;
  return (
    <PaginationFooter
      label={label ?? t("pagination")}
      separated={separated}
      pageSizeControl={
        onPageSizeChange ? (
          <PageSizeSelect
            label={t("perPage")}
            value={pageSize}
            sizes={pageSizes}
            onValueChange={onPageSizeChange}
          />
        ) : null
      }
      status={t("range", {
        from: count === 0 ? 0 : (page - 1) * pageSize + 1,
        to: Math.min(count, page * pageSize),
        count,
      })}
      previousLabel={t("previousPage")}
      nextLabel={t("nextPage")}
      canPrevious={page > 1}
      canNext={page * pageSize < count}
      onPrevious={onPrevious}
      onNext={onNext}
    />
  );
}
