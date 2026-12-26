"use client";

import { cn } from "@/lib/utils";

import { STATUS_LOOK, type MyRequest } from "./look";
import { useRequestWords } from "./useRequestWords";

/** Where a request is, as an icon and a few words. */
export function RequestStatus({ item }: { readonly item: MyRequest }) {
  const words = useRequestWords();
  const { icon: Icon, ink } = STATUS_LOOK[item.status];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm leading-6 text-text">
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0", ink)} />
      {words.status(item)}
    </span>
  );
}
