"use client";

import { Check, Undo2, UserCheck, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { shortName } from "../parts/shortName";
import { verbsOf, versionOf, type Answer, type InboxItem } from "./items";
import type { ItemWords } from "./useItemWords";
import { HOLD_MS, type Phase } from "./useRowDecision";

const DONE_MS = 2_500;
const TAKEN_MS = 6_000;
const LOOK: Readonly<Record<Answer, readonly [LucideIcon, string]>> = {
  YES: [Check, "text-success"],
  RETURN: [Undo2, "text-warning"],
  REJECT: [X, "text-danger"],
};

/** What an answer is called: to give, while it is given, and once it is. */
export function useVerbs(item: InboxItem) {
  const t = useTranslations("Hr.approvals.verbs");
  const verbs = verbsOf(item);
  return {
    say: (answer: Answer, form: "do" | "doing" | "done") =>
      t(`${verbs}.${answer}.${form}` as "DECISION.YES.do"),
    no: t(`${verbs}.no`),
  };
}

/** After a decision: what is happening to the row, in place of its kind. */
export function RowState({
  item,
  phase,
  words,
  onSay,
  onLeave,
}: {
  readonly item: InboxItem;
  readonly phase: Exclude<Phase, { readonly kind: "OPEN" }>;
  readonly words: ItemWords;
  readonly onSay: (text: string) => void;
  readonly onLeave: () => void;
}) {
  const verbs = useVerbs(item);
  if (phase.kind === "TAKEN")
    return <Taken item={item} words={words} onSay={onSay} onLeave={onLeave} />;
  const [Icon, ink] = LOOK[phase.answer];
  const done = phase.kind === "DONE";
  return (
    <StateLine
      {...(done ? { stamp: ink } : {})}
      icon={<Icon aria-hidden="true" className={cn("size-4", ink)} />}
      text={verbs.say(phase.answer, done ? "done" : "doing")}
      said={`${verbs.say(phase.answer, done ? "done" : "doing")} ${words.person(item)}`}
      onSay={onSay}
      {...(done ? { leaves: { after: DONE_MS, onLeave } } : {})}
    />
  );
}

/** Somebody else decided first: who, what and when. Then the row leaves. */
function Taken({
  item,
  words,
  onSay,
  onLeave,
}: {
  readonly item: InboxItem;
  readonly words: ItemWords;
  readonly onSay: (text: string) => void;
  readonly onLeave: () => void;
}) {
  const t = useTranslations("Hr.approvals");
  const outcome = useHrQuery(
    hrRefs.inboxOutcome,
    {
      source: item.source,
      id: item.id,
      ...(item.source === "ACCESS" ? {} : { version: versionOf(item) }),
    },
    false,
  );
  if (outcome === undefined) return <Spinner />;
  const found = outcome.ok && outcome.value.ok ? outcome.value : null;
  const what = t(`outcome.${found?.result ?? "GONE"}`);
  const text = [
    found?.by ? `${shortName(found.by)} ${what}` : what,
    ...(found?.at ? [words.when(found.at)] : []),
  ].join(" · ");
  return (
    <StateLine
      icon={<UserCheck aria-hidden="true" className="size-4" />}
      text={text}
      said={`${words.person(item)} ${text}`}
      onSay={onSay}
      leaves={{ after: TAKEN_MS, onLeave }}
    />
  );
}

function StateLine({
  stamp,
  icon,
  text,
  said,
  onSay,
  leaves,
}: {
  readonly stamp?: string;
  readonly icon: ReactNode;
  readonly text: string;
  readonly said: string;
  readonly onSay: (text: string) => void;
  readonly leaves?: { readonly after: number; readonly onLeave: () => void };
}) {
  const say = useEffectEvent(() => onSay(said));
  useEffect(() => say(), [said]);
  const leave = useEffectEvent(() => leaves?.onLeave());
  const after = leaves?.after;
  useEffect(() => {
    if (after === undefined) return;
    const timer = window.setTimeout(() => leave(), after);
    return () => window.clearTimeout(timer);
  }, [after]);
  return (
    <span
      className={cn(
        "flex items-start gap-1.5 text-text [&>svg]:mt-0.5 [&>svg]:shrink-0",
        stamp &&
          "decision-stamp -my-0.5 w-fit rounded-sm border-2 border-current px-1.5 font-semibold",
        stamp,
      )}
    >
      {icon}
      <span className="min-w-0">{text}</span>
    </span>
  );
}

/** Takes the decision back while its ring still runs. */
export function UndoButton({
  label,
  onUndo,
}: {
  readonly label: string;
  readonly onUndo: () => void;
}) {
  const t = useTranslations("Hr.approvals");
  const button = useRef<HTMLButtonElement>(null);
  // The control that was pressed is gone; this one takes its place.
  useEffect(() => button.current?.focus(), []);
  return (
    <Button
      ref={button}
      type="button"
      variant="ghost"
      aria-label={label}
      onClick={onUndo}
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className="size-4 -rotate-90"
        fill="none"
        strokeWidth="2"
      >
        <circle cx="8" cy="8" r="6.5" className="stroke-data-track" />
        <circle
          cx="8"
          cy="8"
          r="6.5"
          pathLength="100"
          strokeDasharray="100"
          className="stroke-current transition-[stroke-dashoffset] ease-linear [stroke-dashoffset:100] motion-reduce:transition-none motion-reduce:[stroke-dashoffset:0] starting:[stroke-dashoffset:0]"
          style={{ transitionDuration: `${HOLD_MS}ms` }}
        />
      </svg>
      {t("undo")}
    </Button>
  );
}
