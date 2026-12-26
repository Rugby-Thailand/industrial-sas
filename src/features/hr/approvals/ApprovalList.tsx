"use client";

import { useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { CircleCheck } from "lucide-react";

import { ApprovalRow } from "./ApprovalRow";
import { keyOf, mergeRows, type InboxItem } from "./items";
import type { ItemWords } from "./useItemWords";

const NONE: ReadonlySet<string> = new Set();
const withKey = (keys: ReadonlySet<string>, key: string, on: boolean) => {
  if (keys.has(key) === on) return keys;
  const next = new Set(keys);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

/**
 * One page of decisions. The list is live: rows come and go while others
 * decide too, but a row somebody works on stays until its answer is known.
 */
export function ApprovalList({
  items,
  words,
  timezone,
  canMove,
  opened,
}: {
  readonly items: readonly InboxItem[];
  readonly words: ItemWords;
  readonly timezone: string;
  readonly canMove: boolean;
  readonly opened?: boolean;
}) {
  const t = useTranslations("Hr.approvals");
  const area = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(NONE);
  const [decided, setDecided] = useState(NONE);
  const [rows, setRows] = useState(items);
  const live = items.filter((item) => !decided.has(keyOf(item)));
  const shown = mergeRows(rows, live, busy);
  if (shown !== rows) setRows(shown);
  const liveKeys = new Set(live.map(keyOf));

  const onBusy = useCallback(
    (key: string, on: boolean) => setBusy((keys) => withKey(keys, key, on)),
    [],
  );
  const onLeave = (key: string, own: boolean) => {
    setBusy((keys) => withKey(keys, key, false));
    if (own) setDecided((keys) => withKey(keys, key, true));
  };
  const onPassFocus = (key: string) => {
    const all = [
      ...(area.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []),
    ];
    const at = all.findIndex((row) => row.dataset.row === key);
    if (at < 0 || !all[at]!.contains(document.activeElement)) return;
    const next = all[at + 1] ?? all[at - 1];
    (
      next?.querySelector<HTMLElement>("[data-row-name]") ?? area.current
    )?.focus();
  };
  return (
    <div ref={area} tabIndex={-1} className="focus:outline-none">
      <p role="status" className="sr-only">
        {said}
      </p>
      {shown.length === 0 ? (
        <EmptyState
          compact
          icon={<CircleCheck className="text-success" />}
          title={t("nothing")}
        />
      ) : (
        <ul aria-label={t("list")} className="divide-y divide-border">
          {shown.map((item) => (
            <ApprovalRow
              key={keyOf(item)}
              item={item}
              live={liveKeys.has(keyOf(item))}
              words={words}
              timezone={timezone}
              canMove={canMove}
              {...(opened && { opened })}
              onBusy={onBusy}
              onSay={setSaid}
              onLeave={onLeave}
              onPassFocus={onPassFocus}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
