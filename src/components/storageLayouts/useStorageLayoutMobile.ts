"use client";

import { useMediaQuery } from "@/hooks/useMediaQuery";

// Phone: below Tailwind `sm` (640px), the same edge as `max-sm:` utilities.
const query = "(max-width: 639px)";
export function useStorageLayoutMobile() {
  return useMediaQuery(query);
}
