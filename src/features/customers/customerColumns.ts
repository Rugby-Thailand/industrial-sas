"use client";

import { useCallback, useState } from "react";
import { preferences } from "@/lib/browser/storage";

/**
 * Every customer field the list can show. Bookmarked fields are columns in
 * every row; the rest show only when a row is opened.
 */
const CUSTOMER_FIELDS = [
  "tags",
  "products",
  "latestJob",
  "province",
  "contact",
  "phone",
  "address",
  "taxId",
  "notes",
] as const;
export type CustomerField = (typeof CUSTOMER_FIELDS)[number];

const DEFAULT_BOOKMARKS: readonly CustomerField[] = [
  "tags",
  "products",
  "latestJob",
];

/** Customer list fields this viewer has access to see. */
export function visibleCustomerFields(
  canViewWarehouseData: boolean,
  canManage: boolean,
): readonly CustomerField[] {
  return CUSTOMER_FIELDS.filter(
    (field) =>
      ((field !== "products" && field !== "latestJob") ||
        canViewWarehouseData) &&
      (field !== "taxId" || canManage),
  );
}

const isField = (value: unknown): value is CustomerField =>
  typeof value === "string" &&
  (CUSTOMER_FIELDS as readonly string[]).includes(value);

function decode(value: unknown): readonly CustomerField[] {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return DEFAULT_BOOKMARKS;
  const { version, bookmarks } = value as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(bookmarks)) return DEFAULT_BOOKMARKS;
  return [...new Set(bookmarks.filter(isField))];
}

/** One person's bookmarked columns in this browser, in the order they were bookmarked. */
export function useCustomerBookmarks(scope: string) {
  const key = `customer-columns:${scope}`;
  const [state, setState] = useState(() => ({
    key,
    bookmarks: preferences.read(key, decode, DEFAULT_BOOKMARKS),
  }));
  // A different person or organization reads their own bookmarks.
  const current =
    state.key === key
      ? state.bookmarks
      : preferences.read(key, decode, DEFAULT_BOOKMARKS);
  if (state.key !== key) setState({ key, bookmarks: current });
  const save = useCallback(
    (bookmarks: readonly CustomerField[]) => {
      setState({ key, bookmarks });
      preferences.write(key, { version: 1, bookmarks });
    },
    [key],
  );
  const toggle = useCallback(
    (field: CustomerField) =>
      save(
        current.includes(field)
          ? current.filter((item) => item !== field)
          : [...current, field],
      ),
    [current, save],
  );
  const reset = useCallback(() => save(DEFAULT_BOOKMARKS), [save]);
  return { bookmarks: current, toggle, reset };
}
