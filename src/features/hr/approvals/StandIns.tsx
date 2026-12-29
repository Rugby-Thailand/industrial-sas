"use client";

import { useMutation } from "convex/react";
import { ArrowRight, Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";

import { WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { PersonSelect, type Person } from "./PersonSelect";
import { shortDates } from "./useItemWords";

export type StandInList = Extract<
  RefValue<typeof hrRefs.ownStandIns>,
  { readonly ok: true }
>;
type StandIn = StandInList["given"][number];

/** Who decides for the reader and for whom the reader decides, and until when. */
export function StandInLines({
  list,
  onEnded,
}: {
  readonly list: StandInList;
  readonly onEnded: () => void;
}) {
  const t = useTranslations("Hr.approvals.standIn");
  if (list.given.length + list.received.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm leading-6">
      {list.given.map((standIn) => (
        <GivenLine key={standIn.id} standIn={standIn} onEnded={onEnded} />
      ))}
      {list.received.map((standIn) => (
        <li key={standIn.id} className="wrap-anywhere text-muted">
          <StandInText
            standIn={standIn}
            text={t("received", { name: standIn.name })}
          />
        </li>
      ))}
    </ul>
  );
}

function StandInText({
  standIn,
  text,
}: {
  readonly standIn: StandIn;
  readonly text: string;
}) {
  const t = useTranslations("Hr.approvals.standIn");
  const locale = useLocale();
  const dates = shortDates(standIn.fromDate, standIn.toDate, locale);
  return (
    <>
      <span className="text-text">{text}</span>{" "}
      <span className="whitespace-nowrap">{t("dates", { dates })}</span>
      {standIn.kinds === null
        ? null
        : ` · ${standIn.kinds.map((kind) => t(`kinds.${kind}`)).join(" · ")}`}
    </>
  );
}

function GivenLine({
  standIn,
  onEnded,
}: {
  readonly standIn: StandIn;
  readonly onEnded: () => void;
}) {
  const t = useTranslations("Hr.approvals.standIn");
  const end = useMutation(hrRefs.endStandIn);
  const write = useHrWrite(`stand-in-end:${standIn.id}`);
  const [asking, setAsking] = useState(false);
  const stop = () =>
    void write.submit(async (requestId) => {
      const outcome = await end({ requestId, delegationId: standIn.id });
      // The list lets go of the line before its own state is settled.
      if (outcome.ok && outcome.value.written) onEnded();
      return outcome;
    });
  return (
    <li className="space-y-2 text-muted">
      <div className="flex flex-wrap items-center gap-x-1">
        <span className="min-w-0 wrap-anywhere">
          <StandInText
            standIn={standIn}
            text={t("given", { name: standIn.name })}
          />
        </span>
        {asking ? (
          <span
            role="group"
            aria-label={t("endOf", { name: standIn.name })}
            className="flex items-center"
          >
            <Button
              type="button"
              variant="destructive"
              size="sm"
              autoFocus
              pending={write.pending}
              disabled={write.locked}
              onClick={stop}
            >
              {t("endYes")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={write.locked}
              onClick={() => setAsking(false)}
            >
              {t("endNo")}
            </Button>
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("endOf", { name: standIn.name })}
            disabled={write.locked}
            onClick={() => setAsking(true)}
          >
            {t("end")}
          </Button>
        )}
      </div>
      <WriteFeedback
        state={write.state}
        saved={null}
        onRetry={() => void write.retry()}
      />
    </li>
  );
}

/** Hands the reader's own decisions to somebody else for some days. */
export function StandInForm({
  today,
  onSaved,
  onClose,
}: {
  readonly today: string;
  readonly onSaved: (name: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("Hr.approvals.standIn");
  const people = useTranslations("Hr.approvals.people");
  const words = useTranslations("Hr.approvals");
  const form = useTranslations("Hr.form");
  const id = useId();
  const create = useMutation(hrRefs.createStandIn);
  const write = useHrWrite("stand-in-set");
  const [person, setPerson] = useState<Person | null>(null);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const area = useRef<HTMLFormElement>(null);
  useEffect(
    () => area.current?.querySelector<HTMLElement>("button, input")?.focus(),
    [],
  );
  const problems = {
    who: person === null ? people("missing") : undefined,
    dates:
      from === "" || to === "" || to < from || to < today
        ? t("dateInvalid")
        : undefined,
    reason: reason.trim().length < 3 ? form("reasonRequired") : undefined,
  };
  const ready = Object.values(problems).every((text) => text === undefined);
  const draft = useDraftGuard(
    write.state.kind !== "SAVED" &&
      (person !== null ||
        reason.trim() !== "" ||
        from !== today ||
        to !== today),
    onClose,
    write.pending,
  );
  const settle = (state: { readonly kind: string }) => {
    if (state.kind !== "SAVED" || person === null) return;
    draft.settle();
    onSaved(person.displayName);
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (write.locked) return;
    setTried(true);
    if (!ready || person === null) return;
    settle(
      await write.submit((requestId) =>
        create({
          requestId,
          delegateUserId: person.userId as Parameters<
            typeof create
          >[0]["delegateUserId"],
          fromDate: from,
          toDate: to,
          reason: reason.trim(),
        }),
      ),
    );
  };
  const said = (field: keyof typeof problems) =>
    tried && problems[field] !== undefined
      ? { "aria-invalid": true, "aria-describedby": `${id}-${field}` }
      : {};
  return (
    <form
      ref={area}
      noValidate
      aria-label={t("set")}
      onSubmit={(event) => void send(event)}
      className="space-y-2"
    >
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_13rem]">
          <PersonSelect
            id={`${id}-person`}
            label={t("who")}
            surface="stand-in"
            value={person}
            onChange={setPerson}
            disabled={write.locked}
            invalid={tried && person === null}
            describedBy={tried && person === null ? `${id}-who` : undefined}
          />
        </div>
        <div className="flex min-w-0 flex-[1_1_17rem] items-center gap-1.5">
          <Input
            type="date"
            aria-label={t("from")}
            value={from}
            disabled={write.locked}
            onChange={(event) => {
              setFrom(event.target.value);
              // The last day follows a first day that passes it.
              if (event.target.value > to) setTo(event.target.value);
            }}
            {...said("dates")}
            className="min-w-0 flex-1 px-1.5 tabular-nums"
          />
          <ArrowRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted"
          />
          <Input
            type="date"
            aria-label={t("to")}
            value={to}
            min={from > today ? from : today}
            disabled={write.locked}
            onChange={(event) => setTo(event.target.value)}
            {...said("dates")}
            className="min-w-0 flex-1 px-1.5 tabular-nums"
          />
        </div>
        <Input
          aria-label={words("reason")}
          aria-required="true"
          placeholder={words("reasonHint")}
          value={reason}
          maxLength={300}
          disabled={write.locked}
          onChange={(event) => setReason(event.target.value)}
          {...said("reason")}
          className="flex-[1_1_12rem]"
        />
        <div className="ml-auto flex gap-1">
          <IconButton
            label={form("cancel")}
            disabled={write.locked}
            onClick={onClose}
          >
            <X />
          </IconButton>
          <IconButton
            type="submit"
            label={t("save")}
            pending={write.pending}
            keepFocusWhilePending
            aria-disabled={!ready || undefined}
          >
            <Check className={ready ? "text-success" : undefined} />
          </IconButton>
        </div>
      </div>
      {tried
        ? (["who", "dates", "reason"] as const).map((field) =>
            problems[field] === undefined ? null : (
              <p
                key={field}
                id={`${id}-${field}`}
                role="alert"
                className="text-sm text-danger"
              >
                {problems[field]}
              </p>
            ),
          )
        : null}
      <WriteFeedback
        state={write.state}
        saved={null}
        onRetry={() => void write.retry().then(settle)}
      />
    </form>
  );
}
