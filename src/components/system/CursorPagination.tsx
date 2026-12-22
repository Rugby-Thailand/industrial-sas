"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { PaginationFooter } from "./PaginationFooter";
import { PageSizeSelect, CURSOR_PAGE_SIZES } from "./PageSizeSelect";
import type { PageSize } from "@/hooks/useCursorPagination";

// Adapted from ReUI c-pagination-15: cursor navigation has no last-page total.
export function CursorPagination<Size extends PageSize = PageSize>({
  page,
  pageSize,
  pageSizes = CURSOR_PAGE_SIZES as readonly PageSize[] as readonly Size[],
  onPageSizeChange,
  pageSizeDisabled = false,
  onPrevious,
  onNext,
  canPrevious,
  canNext,
  loading = false,
  disabled = false,
  onFirst,
  historyTruncated = false,
  label,
  status,
  separated = true,
  hideOnSinglePage = true,
  testIdPrefix,
}: {
  readonly page: number;
  /** With `onPageSizeChange`, shows the size select; omit both for a fixed size. */
  readonly pageSize?: Size;
  /** Restrict choices to sizes accepted by this endpoint. */
  readonly pageSizes?: readonly Size[];
  readonly onPageSizeChange?: (size: Size) => void;
  readonly pageSizeDisabled?: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly loading?: boolean;
  /** Blocks navigation (e.g. a pending save) without hiding the controls. */
  readonly disabled?: boolean;
  readonly onFirst?: () => void;
  /** Previous cannot reach page 1 (bounded history, interrupted page): offer First. */
  readonly historyTruncated?: boolean;
  readonly label?: string;
  /** Replaces the default “Page n” status. */
  readonly status?: ReactNode;
  readonly separated?: boolean;
  /** Render nothing on page 1 when it is the only page. */
  readonly hideOnSinglePage?: boolean;
  readonly testIdPrefix?: string | undefined;
}) {
  const t = useTranslations("Pagination");
  // A larger page size can make the list one page; keep the way back.
  const enlarged =
    pageSize !== undefined &&
    onPageSizeChange !== undefined &&
    pageSize > Math.min(...pageSizes);
  return (
    <PaginationFooter
      label={label ?? t("pagination")}
      separated={separated}
      hideOnSinglePage={hideOnSinglePage && !enlarged}
      testIdPrefix={testIdPrefix}
      pageSizeControl={
        pageSize !== undefined && onPageSizeChange ? (
          <PageSizeSelect
            label={t("perPage")}
            value={pageSize}
            sizes={pageSizes}
            onValueChange={onPageSizeChange}
            disabled={loading || disabled || pageSizeDisabled}
          />
        ) : null
      }
      status={status ?? t(loading ? "pageLoading" : "page", { page })}
      previousLabel={t("previousPage")}
      nextLabel={t("nextPage")}
      canPrevious={canPrevious}
      canNext={canNext}
      loading={loading}
      disabled={disabled}
      onPrevious={onPrevious}
      onNext={onNext}
      first={
        historyTruncated && onFirst
          ? { label: t("firstPage"), onClick: onFirst }
          : undefined
      }
    />
  );
}
