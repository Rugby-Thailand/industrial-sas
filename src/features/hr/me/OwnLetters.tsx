"use client";

import {
  Ban,
  Check,
  CircleAlert,
  CircleCheck,
  FileWarning,
  Paperclip,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";
import { useQueryParams } from "@/lib/deepLink";
import { myLetterPath } from "@/lib/navigation";
import { cn } from "@/lib/utils";

import { formatBusinessDate, formatDateTime } from "../format";
import { keepDates } from "../parts/keepWords";
import { HrInlineError, useHrError, WriteFeedback } from "../HrShared";
import { RowIcon } from "../parts/RowIcon";
import { useSignedFile } from "../person/useSignedFile";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { useOwnLetters, type OwnLetter } from "./useOwnLetters";

const STATUS: Readonly<
  Record<
    OwnLetter["status"],
    {
      readonly icon: LucideIcon;
      readonly tone: string;
      readonly word: "waiting" | "acknowledged" | "cancelled";
    }
  >
> = {
  ISSUED: { icon: CircleAlert, tone: "text-danger", word: "waiting" },
  ACKNOWLEDGED: {
    icon: CircleCheck,
    tone: "text-success",
    word: "acknowledged",
  },
  CANCELLED: { icon: Ban, tone: "text-muted", word: "cancelled" },
};

function StatusMark({ status }: { readonly status: OwnLetter["status"] }) {
  const t = useTranslations("Hr.myLetters");
  const { icon: Icon, tone, word } = STATUS[status];
  return (
    <span className="flex items-center gap-1.5 text-sm leading-6 text-text">
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0", tone)} />
      {t(word)}
    </span>
  );
}

/** The warning letters written to me, or the one the address names. */
export function OwnLetters() {
  const t = useTranslations("Hr.myLetters");
  const locale = useLocale();
  const id = useQueryParams().get("letter");
  const { outcome } = useOwnLetters();
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) => {
        if (!value.ok) return <HrInlineError code={value.code} />;
        if (id !== null) {
          const letter = value.items.find((found) => found.id === id);
          return letter === undefined ? (
            <HrInlineError code="NOT_FOUND" />
          ) : (
            <Letter key={letter.id} letter={letter} />
          );
        }
        return value.items.length === 0 ? (
          <p className="py-6 text-sm leading-6 text-muted">{t("empty")}</p>
        ) : (
          <RowList flush className="max-w-3xl">
            {value.items.map((letter) => (
              <ListRow
                key={letter.id}
                leading={<RowIcon icon={FileWarning} />}
                title={letter.subject}
                facts={[
                  t(`level.${letter.level}`),
                  keepDates(
                    formatBusinessDate(letter.issuedDate, locale, {
                      short: true,
                    }),
                  ),
                ].join(" · ")}
                status={<StatusMark status={letter.status} />}
                href={myLetterPath(letter.id)}
              />
            ))}
          </RowList>
        );
      }}
    </OutcomeGate>
  );
}

function Letter({ letter }: { readonly letter: OwnLetter }) {
  const t = useTranslations("Hr.myLetters");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const date = (value: string) =>
    formatBusinessDate(value, locale, { short: true });
  const { suspension } = letter;
  const facts = [
    ["incident", date(letter.incidentDate)],
    ["issued", date(letter.issuedDate)],
    [
      "suspended",
      suspension && `${date(suspension.from)} – ${date(suspension.to)}`,
    ],
    ["counts", letter.status !== "CANCELLED" && date(letter.validUntil)],
    ["witness", letter.witness],
    [
      "acknowledgedAt",
      letter.acknowledgedAt !== undefined &&
        formatDateTime(letter.acknowledgedAt, locale, timezone),
    ],
  ] as const;
  return (
    <article className="max-w-3xl space-y-4">
      <header className="space-y-1">
        <h2 className="text-lg leading-7 font-semibold wrap-anywhere text-text">
          {letter.subject}
        </h2>
        <p className="text-sm leading-6 text-muted">
          {[t(`level.${letter.level}`), letter.number].join(" · ")}
        </p>
        {letter.status === "ISSUED" ? null : (
          <StatusMark status={letter.status} />
        )}
        {letter.status === "CANCELLED" ? (
          <p className="text-sm leading-6 text-text">{t("cancelledHint")}</p>
        ) : null}
      </header>
      <p className="text-base leading-7 wrap-anywhere whitespace-pre-line text-text">
        {letter.details}
      </p>
      <LetterFiles letter={letter} />
      <DescriptionList
        layout="lines"
        items={facts.flatMap(([id, value]) =>
          value ? [{ id, label: t(id), value }] : [],
        )}
      />
      {letter.employeeStatement === undefined ? null : (
        <div className="text-sm leading-6">
          <h3 className="text-muted">{t("words")}</h3>
          <p className="wrap-anywhere whitespace-pre-line text-text">
            {letter.employeeStatement}
          </p>
        </div>
      )}
      {letter.status === "ISSUED" ? <Acknowledge letter={letter} /> : null}
    </article>
  );
}

function LetterFiles({ letter }: { readonly letter: OwnLetter }) {
  const t = useTranslations("Hr.myLetters");
  const message = useHrError();
  const sign = useMutation(hrRefs.openMyWarningFile);
  const { open, pending, failed } = useSignedFile((attachmentId) =>
    sign({ warningId: letter.id, attachmentId: attachmentId as never }),
  );
  if (letter.attachments.length === 0) return null;
  return (
    <div>
      <ul>
        {letter.attachments.map((file) => (
          <li key={file.id}>
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 h-auto max-w-full justify-start text-left whitespace-normal text-link dense:-ml-2.5"
              disabled={pending !== null}
              aria-label={t("file", { name: file.fileName })}
              onClick={() => void open(file.id)}
            >
              <Paperclip aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">{file.fileName}</span>
            </Button>
          </li>
        ))}
      </ul>
      {failed === null ? null : (
        <p role="alert" className="text-sm leading-6 text-danger">
          {message(failed)}
        </p>
      )}
    </div>
  );
}

/** Read, with one's own words when somebody has any. It stands last, after the letter. */
function Acknowledge({ letter }: { readonly letter: OwnLetter }) {
  const t = useTranslations("Hr.myLetters");
  const id = useId();
  const acknowledge = useMutation(hrRefs.acknowledgeWarning);
  const write = useHrWrite(
    `warning-acknowledge:${letter.id}`,
    undefined,
    letter.version,
  );
  const [statement, setStatement] = useState("");
  const guard = useNavigationDraft({
    dirty: !write.locked && statement.trim() !== "",
    pending: write.pending,
    discard: () => setStatement(""),
  });
  // The letter itself then says that it was acknowledged, and shows the words.
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") guard.settle(() => setStatement(""));
  };
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const words = statement.trim();
        void write
          .submit((requestId) =>
            acknowledge({
              requestId,
              warningId: letter.id,
              expectedVersion: letter.version,
              ...(words === "" ? {} : { statement: words }),
            }),
          )
          .then(finish);
      }}
    >
      <Textarea
        aria-label={t("words")}
        placeholder={t("wordsOptional")}
        value={statement}
        rows={2}
        maxLength={2000}
        disabled={write.locked}
        onChange={(event) => setStatement(event.target.value)}
      />
      {write.state.kind === "PENDING" ? null : (
        <WriteFeedback
          state={write.state}
          onRetry={() => void write.retry().then(finish)}
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        <p
          id={`${id}-means`}
          className="min-w-0 flex-1 basis-44 text-sm leading-6 text-muted"
        >
          {t("notAgreeing")}
        </p>
        <Button
          type="submit"
          pending={write.pending}
          pendingLabel={t("saving")}
          disabled={write.locked}
          aria-describedby={`${id}-means`}
        >
          <Check aria-hidden="true" />
          {t("acknowledge")}
        </Button>
      </div>
    </form>
  );
}
