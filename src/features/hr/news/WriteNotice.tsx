"use client";

import { CheckCheck, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice as Message } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { useKeptResult } from "@/hooks/useKeptResult";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { useHrError, WriteFeedback } from "../HrShared";
import { InlineAsk } from "../parts/InlineAsk";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { AudiencePicker, countOf, type AudienceCount } from "./AudiencePicker";
import type { NoticeAudience } from "./notice";

/** What Write starts from: nothing, a saved draft, or a sent notice to correct. */
export interface NoticeDraft {
  readonly _id?: string;
  readonly version: number;
  readonly title: string;
  readonly body: string;
  /** null until somebody chooses; the widest allowed audience shows meanwhile. */
  readonly audience: NoticeAudience | null;
  readonly pinned: boolean;
  readonly acknowledgmentRequired: boolean;
  readonly replacesId?: string;
}
export const EMPTY_DRAFT: NoticeDraft = {
  version: 0,
  title: "",
  body: "",
  audience: null,
  pinned: false,
  acknowledgmentRequired: false,
};
type Saved = {
  readonly documentId: string;
  readonly version: number;
  readonly recipientCount?: number;
};
/** The most workplaces that fit as words; more become a searchable list. */
const WORDS = 12;

/**
 * Title, message, who gets it, and whether to confirm. Sending asks once with
 * the number of people, because a sent notice cannot be changed. It saves the
 * draft first, so a refused sending loses nothing.
 */
export function WriteNotice({
  initial,
  onSent,
  onSaved,
}: {
  readonly initial: NoticeDraft;
  readonly onSent: (noticeId: string, people: number) => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.news.writer");
  const rules = useTranslations("Hr.news.policy");
  const reason = useHrError();
  const { sites, sitesComplete } = useHrAccess();
  const save = useMutation(hrRefs.saveAnnouncementDraft);
  const publish = useMutation(hrRefs.publishAnnouncement);
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [asking, setAsking] = useState(false);
  const write = useHrWrite<Saved>(
    `announcement-editor:${initial._id ?? initial.replacesId ?? "new"}`,
  );
  const sending = useRef<"SAVE" | "SAVE_TO_SEND" | "SEND">("SAVE");
  const [kept, setKept] = useState(false);
  const formId = useId();

  const words = sitesComplete !== false && sites.length <= WORDS;
  const counted = words
    ? sites.map((site) => site.id)
    : [...(draft.audience?.warehouseIds ?? [])].slice(0, 50);
  const answer = usePointInTimeQuery(hrRefs.announcementAudience, {
    warehouseIds: counted,
  });
  // Choosing another workplace keeps the rules and Everyone on screen.
  const { data: counts } = useKeptResult<AudienceCount>(
    answer.data?.ok && answer.data.value.ok ? answer.data.value : undefined,
    "audience",
    counted.join(),
  );
  const audience = effectiveAudience(draft.audience, counts, sites);
  const reached = countOf(audience, counts);
  const people = reached?.people;
  const noAccount = reached?.noAccount ?? 0;
  const confirmation =
    draft.acknowledgmentRequired || counts?.policy?.confirmation === true;

  const complete = Boolean(draft.title.trim() && draft.body.trim());
  const missing =
    counts?.policy === null
      ? rules("off")
      : !complete
        ? t("needText")
        : audience === null && counts
          ? t("needAudience")
          : people === 0
            ? t(noAccount > 0 ? "needAccounts" : "needPeople")
            : people === null
              ? t("tooMany")
              : null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);

  const change = (patch: Partial<NoticeDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setAsking(false);
    setKept(false);
    write.reset();
  };
  const afterSave = (saved: Saved) => {
    const next = { ...draft, _id: saved.documentId, version: saved.version };
    setBaseline(next);
    setDraft(next);
    return next;
  };
  const sendSave = () =>
    write.submit(
      (requestId) =>
        save({
          requestId,
          ...(baseline._id ? { announcementId: baseline._id } : {}),
          expectedVersion: baseline.version,
          title: draft.title,
          body: draft.body,
          audience: {
            mode: audience!.mode,
            warehouseIds: [...audience!.warehouseIds],
          },
          acknowledgmentRequired: draft.acknowledgmentRequired,
          pinned: draft.pinned,
          ...(draft.replacesId ? { replacesId: draft.replacesId } : {}),
        }),
      undefined,
      "hr.announcements.saveDraft",
    );
  const guard = useNavigationDraft({
    dirty: dirty && !write.locked,
    pending: write.pending,
    discard: () => setDraft(baseline),
    save: async () => {
      sending.current = "SAVE";
      const result = await sendSave();
      if (result.kind !== "SAVED") return false;
      afterSave(result.value);
      return true;
    },
    ...(complete && audience ? {} : { saveBlockedReason: t("needText") }),
  });
  /** What follows an answer, whether it came at once or after a retry. */
  const follow = async (result: HrWriteState<Saved>): Promise<void> => {
    if (result.kind !== "SAVED") {
      if (sending.current === "SEND" && result.kind !== "UNCERTAIN")
        setKept(true);
      return;
    }
    if (sending.current === "SEND") {
      const { documentId, recipientCount } = result.value;
      guard.settle(() => onSent(documentId, recipientCount ?? people ?? 0));
      return;
    }
    const saved = afterSave(result.value);
    if (sending.current === "SAVE") {
      guard.settle(onSaved);
      return;
    }
    await sendSaved(saved);
  };
  const sendSaved = async (saved: NoticeDraft) => {
    sending.current = "SEND";
    await follow(
      await write.submit(
        (requestId) =>
          publish({
            requestId,
            announcementId: saved._id!,
            expectedVersion: saved.version,
          }),
        undefined,
        "hr.announcements.publish",
      ),
    );
  };
  const saveDraft = async () => {
    sending.current = "SAVE";
    await follow(await sendSave());
  };
  const send = async () => {
    setAsking(false);
    setKept(false);
    if (baseline._id && !dirty) return await sendSaved(baseline);
    sending.current = "SAVE_TO_SEND";
    await follow(await sendSave());
  };
  const line =
    "rounded-none border-0 border-b border-input bg-transparent px-1 disabled:bg-transparent";
  const refused =
    write.state.kind === "REFUSED" ? reason(write.state.code) : undefined;
  return (
    <form
      className="max-w-2xl space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!missing && people && !write.locked) setAsking(true);
      }}
    >
      {draft.replacesId ? (
        <p className="text-sm leading-6 text-muted">{t("revisionHint")}</p>
      ) : null}
      <Input
        aria-label={t("title")}
        placeholder={t("title")}
        value={draft.title}
        maxLength={200}
        autoFocus
        disabled={write.locked}
        className={`${line} text-lg leading-8 font-semibold dense:text-lg`}
        onChange={(event) => change({ title: event.target.value })}
      />
      <Textarea
        aria-label={t("body")}
        placeholder={t("body")}
        value={draft.body}
        maxLength={12000}
        rows={3}
        disabled={write.locked}
        className={`${line} min-h-24 leading-7 dense:text-[0.9375rem]`}
        onChange={(event) => change({ body: event.target.value })}
      />
      <AudiencePicker
        value={audience}
        counts={counts}
        words={words}
        disabled={write.locked}
        onChange={(next) => change({ audience: next })}
      />
      {noAccount > 0 ? (
        <p className="text-sm leading-6 text-muted">
          {t("noAccount", { count: noAccount })}
        </p>
      ) : null}
      {answer.error !== undefined || (answer.data && !counts) ? (
        <p role="alert" className="text-sm leading-6 text-danger">
          {t("countFailed")}
        </p>
      ) : null}
      <div className="flex min-h-touch items-center gap-3">
        <CheckCheck aria-hidden="true" className="size-5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 text-sm leading-6 text-text">
          {t("confirm")}
          {counts?.policy?.confirmation ? (
            <span className="block text-xs leading-5 text-muted">
              {t("confirmLocked")}
            </span>
          ) : null}
        </span>
        <AnimatedToggle
          label={t("confirm")}
          checked={confirmation}
          disabled={write.locked || counts?.policy?.confirmation === true}
          onChange={(acknowledgmentRequired) =>
            change({ acknowledgmentRequired })
          }
        />
      </div>
      {kept ? (
        <Message
          tone="danger"
          role="alert"
          title={t("keptDraft")}
          {...(refused === undefined ? {} : { body: refused })}
        />
      ) : write.state.kind === "IDLE" ||
        write.state.kind === "SAVED" ||
        write.state.kind === "PENDING" ? null : (
        <WriteFeedback
          state={write.state}
          onRetry={() => void write.retry().then(follow)}
        />
      )}
      {asking ? (
        <div className="border-t border-border pt-3">
          <InlineAsk question={t("ask", { count: people ?? 0 })}>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setAsking(false)}
            >
              {t("cancel")}
            </Button>
            <Button type="button" autoFocus onClick={() => void send()}>
              <Send aria-hidden="true" />
              {t("sendNow")}
            </Button>
          </InlineAsk>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {missing ? (
            <p
              id={`${formId}-missing`}
              className="min-w-0 flex-1 text-sm leading-6 text-muted"
            >
              {missing}
            </p>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            disabled={
              !complete ||
              !audience ||
              write.locked ||
              (!!baseline._id && !dirty)
            }
            onClick={() => void saveDraft()}
          >
            {t("save")}
          </Button>
          <Button
            type="submit"
            pending={write.pending}
            pendingLabel={t("sending")}
            disabled={!!missing || !people || write.locked}
            aria-describedby={missing ? `${formId}-missing` : undefined}
          >
            {people ? t("send", { count: people }) : t("sendPlain")}
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * The audience in force. Until somebody chooses it is everybody, or the only
 * workplace; an audience the rules no longer allow counts as not chosen.
 */
function effectiveAudience(
  chosen: NoticeAudience | null,
  counts: AudienceCount | undefined,
  sites: readonly { readonly id: string }[],
): NoticeAudience | null {
  if (chosen?.mode === "SITES")
    return chosen.warehouseIds.length ? chosen : null;
  if (!counts) return chosen;
  if (counts.everyone) return { mode: "ORGANIZATION", warehouseIds: [] };
  return chosen === null && sites.length === 1
    ? { mode: "SITES", warehouseIds: [sites[0]!.id] }
    : null;
}
