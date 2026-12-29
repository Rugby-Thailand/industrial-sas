"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useDisclosure } from "@/components/ui/Disclosure";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { cn } from "@/lib/utils";
import { shortName } from "../parts/shortName";

export interface ProgressCount {
  readonly acknowledgmentRequired: boolean;
  /** Who can open the app; `noAccount` more got it and cannot yet. */
  readonly total: number;
  readonly noAccount: number;
  readonly read: number;
  readonly confirmed: number;
  /** The first 50 who have not confirmed. */
  readonly waiting: readonly { readonly id: string; readonly name: string }[];
}

/** How far a notice has reached: a bar, the same in words, and who is left. */
export function NoticeProgress({
  count,
  failed,
  onRetry,
  startOpen = false,
}: {
  readonly count: ProgressCount | undefined;
  readonly failed: boolean;
  readonly onRetry: () => void;
  readonly startOpen?: boolean;
}) {
  const t = useTranslations("Hr.news.progress");
  const names = useDisclosure({ defaultOpen: startOpen });
  if (failed)
    return (
      <p role="alert" className="flex flex-wrap items-center gap-x-2 text-sm">
        {t("failed")}
        <Button type="button" variant="ghost" onClick={onRetry}>
          {t("retry")}
        </Button>
      </p>
    );
  // The room is kept, so the text above does not move when the count arrives.
  if (!count) return <div aria-hidden="true" className="h-8" />;
  const done = count.acknowledgmentRequired ? count.confirmed : count.read;
  const waiting = count.acknowledgmentRequired ? count.total - done : 0;
  const more = waiting - count.waiting.length;
  return (
    <div className="space-y-1">
      <div
        aria-hidden="true"
        className="h-2 max-w-md overflow-hidden rounded-full bg-data-track"
      >
        <div
          className="h-full rounded-full bg-data-1 forced-colors:bg-[CanvasText]"
          style={{ width: `${count.total ? (done / count.total) * 100 : 0}%` }}
        />
      </div>
      <p className="text-sm leading-6 text-muted">
        {t(count.acknowledgmentRequired ? "confirmed" : "read", {
          done,
          total: count.total,
        })}
        {count.noAccount > 0 ? (
          <> · {t("noAccount", { count: count.noAccount })}</>
        ) : null}
      </p>
      {waiting > 0 ? (
        <>
          <Button variant="ghost" className="-ml-3" {...names.toggle}>
            <ChevronRight
              aria-hidden="true"
              className={cn(
                "transition-transform motion-reduce:transition-none",
                names.open && "rotate-90",
              )}
            />
            {t("waiting", { left: waiting })}
          </Button>
          {names.open ? (
            <ul
              id={names.panelId}
              className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-sm leading-6 text-text"
            >
              {count.waiting.map((person) => (
                <li key={person.id} className="flex items-center gap-2">
                  <EntityAvatar
                    name={person.name}
                    size="sm"
                    className="size-6"
                  />
                  <span aria-hidden="true">{shortName(person.name)}</span>
                  <span className="sr-only">{person.name}</span>
                </li>
              ))}
              {more > 0 ? (
                <li className="text-muted">{t("more", { left: more })}</li>
              ) : null}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
