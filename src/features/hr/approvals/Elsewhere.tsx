"use client";

import { ChevronDown, UserRoundPen } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/skeleton";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { HrInlineError } from "../HrShared";
import { keepDates } from "../parts/keepWords";
import { shortName } from "../parts/shortName";
import { KindIcon } from "./ItemPicture";
import type { ElsewhereItem } from "./items";
import { MoveForm } from "./MoveForm";
import type { ItemWords } from "./useItemWords";

/**
 * Requests that wait for other people, for HR: when one of them is away, the
 * step moves to somebody else. HR decides nothing here.
 */
export function Elsewhere({
  today,
  words,
}: {
  readonly today: string;
  readonly words: ItemWords;
}) {
  const t = useTranslations("Hr.approvals");
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section>
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="-ml-3 aria-expanded:bg-transparent"
      >
        {t("elsewhere.show")}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </Button>
      {open ? (
        <div id={id}>
          <ElsewhereList today={today} words={words} />
        </div>
      ) : null}
    </section>
  );
}

function ElsewhereList({
  today,
  words,
}: {
  readonly today: string;
  readonly words: ItemWords;
}) {
  const t = useTranslations("Hr.approvals");
  const area = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  const outcome = useHrQuery(hrRefs.inboxElsewhere, { today }, false);
  if (outcome === undefined)
    return (
      <div role="status" aria-busy="true" aria-label={t("loading")}>
        <Skeleton className="h-10 w-full" />
      </div>
    );
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  if (!outcome.value.ok) return <HrInlineError code={outcome.value.code} />;
  const { items, complete } = outcome.value;
  return (
    <div ref={area} tabIndex={-1} className="focus:outline-none">
      <p role="status" className="sr-only">
        {said}
      </p>
      {items.length === 0 ? (
        <p className="py-2 text-sm text-muted">{t("elsewhere.none")}</p>
      ) : (
        <ul aria-label={t("elsewhere.show")} className="divide-y divide-border">
          {items.map((item) => (
            <ElsewhereRow
              key={`${item.id}:${item.version}`}
              item={item}
              words={words}
              onMoved={(name) => {
                setSaid(t("move.done", { name }));
                area.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      {complete ? null : (
        <p className="py-2 text-[0.8125rem] text-muted">
          {t("elsewhere.more")}
        </p>
      )}
    </div>
  );
}

function ElsewhereRow({
  item,
  words,
  onMoved,
}: {
  readonly item: ElsewhereItem;
  readonly words: ItemWords;
  readonly onMoved: (name: string) => void;
}) {
  const t = useTranslations("Hr.approvals");
  const move = useRef<HTMLButtonElement>(null);
  const [moving, setMoving] = useState(false);
  const names = item.waitsFor.flatMap((name) => (name ? [name] : []));
  const label = t("move.title", words.names(item));
  return (
    <li className="py-2">
      <div className="flex items-start gap-3">
        <EntityAvatar name={words.person(item)} size="sm" />
        <div className="min-w-0 flex-1 text-[0.8125rem] leading-5 text-muted md:flex md:items-center md:gap-3">
          <p className="min-w-0 md:w-56">
            <span className="block text-sm leading-6 font-semibold wrap-anywhere text-text">
              {shortName(words.person(item))}
            </span>
            <span className="flex items-start gap-1.5">
              <KindIcon item={item} />
              <span className="min-w-0">{keepDates(words.title(item))}</span>
            </span>
          </p>
          <p className="min-w-0 wrap-anywhere">
            {names.length === 0
              ? t("elsewhere.nobody")
              : t("elsewhere.waits", {
                  names: names.map(shortName).join(" · "),
                })}
          </p>
        </div>
        <IconButton
          ref={move}
          label={label}
          aria-expanded={moving}
          onClick={() => setMoving(!moving)}
          className="aria-expanded:bg-transparent"
        >
          <UserRoundPen />
        </IconButton>
      </div>
      {moving ? (
        <div className="pt-2 pl-11">
          <MoveForm
            item={item}
            label={label}
            onMoved={(name) => onMoved(shortName(name))}
            onClose={() => {
              setMoving(false);
              move.current?.focus();
            }}
          />
        </div>
      ) : null}
    </li>
  );
}
