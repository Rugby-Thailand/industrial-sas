"use client";

import { Check, ChevronDown, UserRoundPen, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { IconButton } from "@/components/ui/IconButton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

import { HrInlineError, WriteFeedback } from "../HrShared";
import { keepDates } from "../parts/keepWords";
import { shortName } from "../parts/shortName";
import { ItemDetails } from "./ItemDetails";
import { KindIcon, ItemPicture } from "./ItemPicture";
import {
  keyOf,
  opensFirst,
  refusalsOf,
  verbsOf,
  type Answer,
  type InboxItem,
} from "./items";
import { MoveForm } from "./MoveForm";
import { RowState, UndoButton, useVerbs } from "./RowState";
import { SendBack } from "./SendBack";
import { answerNotSaved } from "./lateRefusals";
import type { ItemWords } from "./useItemWords";
import { useRowDecision } from "./useRowDecision";

/** What a row tells the list it stands in. */
export interface RowEvents {
  /** Somebody works on the row, so it must keep its place. */
  readonly onBusy: (key: string, busy: boolean) => void;
  readonly onSay: (text: string) => void;
  /** The row may leave; `decided` when the reader's own answer was saved. */
  readonly onLeave: (key: string, decided: boolean) => void;
  /** Its controls are about to go: move focus on if it is in the row. */
  readonly onPassFocus: (key: string) => void;
}

/**
 * One decision: who asks, for what, a picture of it, and yes or no. The row
 * itself opens the exact facts. Money and access open before they can be
 * decided.
 */
export function ApprovalRow({
  item,
  live,
  words,
  timezone,
  canMove,
  opened = false,
  onBusy,
  onSay,
  onLeave,
  onPassFocus,
}: RowEvents & {
  readonly item: InboxItem;
  /** False once the list has let go of a row that is still worked on. */
  readonly live: boolean;
  readonly words: ItemWords;
  readonly timezone: string;
  /** HR may hand a request to another person. */
  readonly canMove: boolean;
  /** Shows the exact facts from the start. */
  readonly opened?: boolean;
}) {
  const t = useTranslations("Hr.approvals");
  const blocked = useTranslations("Access.approvals.blockedBy");
  const id = useId();
  const key = keyOf(item);
  const verbs = useVerbs(item);
  const name = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(opened);
  const [form, setForm] = useState<"NO" | "MOVE" | null>(null);
  const [reason, setReason] = useState("");
  const identity = useHrAccess().identityKey ?? "anonymous";
  const decision = useRowDecision({
    item,
    live,
    onEnding: () => onPassFocus(key),
    onUnsaved: () => {
      const { title, name: who } = words.names(item);
      answerNotSaved({
        by: identity,
        what: `${title} · ${who}`,
        title: t("leftUnsent.title"),
        open: t("leftUnsent.open"),
        close: t("leftUnsent.close"),
      });
    },
  });
  const { phase, write } = decision;
  const asking = phase.kind === "OPEN";
  const refusing = asking && form === "NO";
  const moving = asking && form === "MOVE";
  const closeForm = () => {
    setForm(null);
    setReason("");
    name.current?.focus();
  };
  useDraftGuard(refusing && reason.trim() !== "", closeForm, write.pending);

  const busy = open || form !== null || !asking || write.locked;
  useEffect(() => {
    onBusy(key, busy);
    return () => onBusy(key, false);
  }, [busy, key, onBusy]);

  const first = opensFirst(item);
  const isAccess = item.source === "ACCESS";
  const direct = isAccess && phase.kind === "SENDING";
  // A change of the reader's own access is somebody else's to approve.
  const blockedBy = isAccess ? item.blockedBy : null;
  const label = (action: string) =>
    t("action", { action, ...words.names(item) });
  const refusals = refusalsOf(item, decision.noLongerFits);
  const answer = (value: Answer) => {
    decision.decide(value, value === "YES" ? "" : reason);
    if (value === "YES") setForm(null);
    if (!isAccess) setOpen(false);
  };
  const undo = () => {
    decision.undo();
    // A refusal goes back to its form, which takes the focus itself.
    if (form === null) name.current?.focus();
  };
  // An access change is turned down without a reason, so nothing is asked.
  const refuse = () => {
    if (decision.locked) return;
    if (isAccess) answer("REJECT");
    else setForm("NO");
  };

  const line = words.line(item);
  const moves = canMove && canHandOver(item);
  return (
    <li
      data-row={key}
      data-decided={phase.kind === "DONE" || undefined}
      className="grid grid-rows-[1fr] py-3 first:pt-1"
    >
      <div
        className={cn("min-h-0", phase.kind === "DONE" && "overflow-hidden")}
      >
        <div className="relative grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 md:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_7rem] md:items-center">
          <EntityAvatar name={words.person(item)} size="sm" />
          <div className="min-w-0">
            <button
              ref={name}
              type="button"
              data-row-name
              aria-label={`${words.person(item)} ${words.title(item)}`}
              aria-expanded={open}
              aria-controls={open ? `${id}-details` : undefined}
              aria-describedby={line ? `${id}-line` : undefined}
              onClick={() => setOpen(!open)}
              className="block max-w-full rounded-sm text-left text-sm leading-6 font-semibold wrap-anywhere text-text focus-ring after:absolute after:inset-x-0 after:-inset-y-2"
            >
              {words.shortPerson(item)}
            </button>
            <div className="text-[0.8125rem] leading-5 text-muted">
              {phase.kind === "OPEN" || direct ? (
                <span className="flex items-start gap-1.5">
                  <KindIcon item={item} />
                  <span className="min-w-0">
                    {keepDates(words.title(item))}
                  </span>
                </span>
              ) : (
                <RowState
                  item={item}
                  phase={phase}
                  words={words}
                  onSay={onSay}
                  onLeave={() => {
                    onPassFocus(key);
                    if (phase.kind !== "DONE") decision.reopen();
                    onLeave(key, phase.kind === "DONE");
                  }}
                />
              )}
            </div>
          </div>
          <div className="col-start-3 row-start-1 flex items-center justify-end md:col-start-4">
            {phase.kind === "HOLDING" ? (
              <span className="relative z-1">
                <UndoButton
                  label={t("undoOf", words.names(item))}
                  onUndo={undo}
                />
              </span>
            ) : !asking || refusing || write.locked ? null : first ? (
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "m-2.5 size-5 text-link transition-transform motion-reduce:transition-none",
                  open && "rotate-180",
                )}
              />
            ) : (
              <span className="relative z-1 flex items-center">
                {refusals.length > 0 ? (
                  <IconButton label={label(verbs.no)} onClick={refuse}>
                    <X />
                  </IconButton>
                ) : null}
                <IconButton
                  label={label(verbs.say("YES", "do"))}
                  onClick={() => answer("YES")}
                >
                  <Check className="size-5 text-success" />
                </IconButton>
              </span>
            )}
          </div>
          <div className="col-span-2 col-start-2 min-w-0 space-y-1 md:col-span-1 md:col-start-3 md:row-start-1">
            <ItemPicture item={item} words={words} timezone={timezone} />
            {line ? (
              <p
                id={`${id}-line`}
                className="text-[0.8125rem] leading-5 wrap-anywhere text-muted tabular-nums"
              >
                {keepDates(line)}
              </p>
            ) : null}
          </div>
        </div>
        <div className="space-y-2 pl-11 not-empty:pt-2">
          {open ? (
            <div id={`${id}-details`} className="space-y-2">
              <ItemDetails item={item} words={words} />
              {blockedBy ? (
                <p id={`${id}-blocked`} className="text-sm leading-6 text-text">
                  {blocked(blockedBy)}
                </p>
              ) : null}
              {form === null && (asking || direct) && (first || moves) ? (
                <div className="flex flex-wrap items-center gap-2">
                  {moves ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="-ml-3"
                      aria-label={label(t("move.do"))}
                      disabled={write.locked}
                      onClick={() => setForm("MOVE")}
                    >
                      <UserRoundPen aria-hidden="true" />
                      {t("move.do")}
                    </Button>
                  ) : null}
                  {first ? (
                    <div className="ml-auto flex flex-wrap justify-end gap-2">
                      {refusals.length > 0 ? (
                        <Button
                          type="button"
                          variant={isAccess ? "destructive" : "ghost"}
                          aria-label={label(verbs.no)}
                          aria-disabled={decision.locked || undefined}
                          onClick={refuse}
                        >
                          {isAccess ? null : <X aria-hidden="true" />}
                          {isAccess ? verbs.say("REJECT", "do") : verbs.no}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        aria-label={label(verbs.say("YES", "do"))}
                        // Not disabled, which would drop the focus while it is sent.
                        aria-disabled={
                          decision.locked || blockedBy !== null || undefined
                        }
                        aria-describedby={
                          blockedBy ? `${id}-blocked` : undefined
                        }
                        aria-busy={direct || undefined}
                        onClick={() => {
                          if (blockedBy === null) answer("YES");
                        }}
                      >
                        {direct ? <Spinner aria-hidden="true" /> : null}
                        {verbs.say("YES", "do")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {refusing ? (
            <SendBack
              label={label(verbs.no)}
              answers={refusals}
              say={(value) => verbs.say(value, "do")}
              reason={reason}
              disabled={write.locked}
              onReason={setReason}
              onAnswer={answer}
              onClose={closeForm}
            />
          ) : null}
          {moving && item.source === "REQUEST" ? (
            <MoveForm
              item={item}
              label={t("move.title", words.names(item))}
              onClose={closeForm}
              onMoved={(to) => {
                onSay(t("move.done", { name: shortName(to) }));
                onPassFocus(key);
                onLeave(key, true);
              }}
            />
          ) : null}
          {asking && !moving && write.state.kind === "REFUSED" ? (
            <HrInlineError code={write.state.code} />
          ) : asking && !moving ? (
            <WriteFeedback
              state={write.state}
              saved={null}
              onRetry={decision.retry}
            />
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** A colleague's own agreement cannot be given by somebody else. */
const canHandOver = (item: InboxItem) =>
  item.source === "REQUEST" && verbsOf(item) === "DECISION";
