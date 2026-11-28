"use client";

import { useMediaQuery } from "@/hooks/useMediaQuery";

// Phone: below Tailwind `sm` (640px), the same edge as `max-sm:` utilities
// (range syntax, so fractional widths such as 639.5px are included).
const query = "(width < 640px)";
export function useStorageLayoutMobile() {
  return useMediaQuery(query);
}
