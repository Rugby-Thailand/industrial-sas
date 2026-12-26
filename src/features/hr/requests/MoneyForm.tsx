"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Textarea } from "@/components/ui/textarea";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import { cn } from "@/lib/utils";

import { fileLimit } from "../../../../convex/model/hr/files";
import { useHrError } from "../HrShared";
import { baht, satangOf } from "../parts/money";
import { sentOf, type Route, type Sent } from "./Approvers";
import { EMPTY, type FormKind, type MoneyKind } from "./draft";
import { AttachButton, FileList } from "./Files";
import { KindPicker } from "./KindPicker";
import { FIELD_LINE, type MyRequest } from "./look";
import {
  filesHeld,
  hasMoneyWork,
  moneyDetails,
  moneyMissing,
  type AdvanceRules,
  type Category,
  type MoneyDraft,
} from "./money";
import { AdvanceFields, ExpenseFields } from "./moneyFields";
import type { Settings } from "./RequestForm";
import { SendPart } from "./SendPart";
import { useBrokenRule, useRefusalWords } from "./useRules";
import { useSend } from "./useSend";
import { useUploads } from "./useUploads";

/** The most an expense may be called by; the server cuts nothing. */
const MAX_TITLE = 200;

/** Money: an expense to get back, or pay ahead of the pay day. */
export function MoneyForm({
  kinds,
  kind,
  initial,
  typed,
  categories,
  rules,
  settings,
  today,
  employeeId,
  returned,
  onKind,
  onSent,
}: {
  readonly kinds: readonly FormKind[];
  readonly kind: MoneyKind;
  readonly initial: MoneyDraft;
  /** Already filled in before another kind was looked at. */
  readonly typed?: MoneyDraft | undefined;
  readonly categories: readonly Category[];
  readonly rules: AdvanceRules | null;
  readonly settings: Settings;
  readonly today: string;
  readonly employeeId: string;
  /** A request that was sent back, to correct and send again. */
  readonly returned?: MyRequest | undefined;
  readonly onKind: (kind: FormKind, draft: MoneyDraft) => void;
  readonly onSent: (sent: Sent) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const reasonOf = useHrError();
  const [draft, setDraft] = useState(typed ?? initial);
  const [baseline] = useState(initial);
  const [uploadAt, setUploadAt] = useState<string | null>(null);
  const uploads = useUploads(fileLimit(kind));
  const filesLeft = fileLimit(kind).most - filesHeld(draft);
  const expense = kind === "EXPENSE";
  const setting = settings.find(({ key }) => key === kind);
  const needsFile =
    setting?.attachmentRequired === true ||
    (!expense && rules?.approvalDocumentRequired === true);
  const missing = moneyMissing(kind, draft, {
    today,
    categories,
    rules,
    reasonRequired: setting?.reasonRequired !== false,
    fileRequired: setting?.attachmentRequired === true,
  });
  const amount = expense ? null : satangOf(draft.amount);
  const rule = useBrokenRule({
    kind,
    setting,
    date: expense ? draft.date : today,
    // What is still owed, and the salary, count against the limit too.
    amountSatang:
      amount !== null && missing !== "advanceLimit" ? amount : undefined,
    returned,
  });
  const refusalWords = useRefusalWords(setting);
  const over =
    missing === "lineLimit" || missing === "advanceLimit" || rule !== null;
  const closed = !expense && rules?.enabled !== true;
  const hint = closed
    ? reasonOf("ADVANCE_NOT_CONFIGURED")
    : missing === "advanceLimit"
      ? t("money.most", { amount: baht(rules?.maxAmountSatang ?? 0) })
      : rule !== null
        ? refusalWords(rule)
        : missing === null
          ? null
          : t(`money.need.${missing}`);
  const decided = useQuery(hrRefs.requestRoute, { kind });
  const route: Route | undefined =
    decided?.ok && decided.value.ok ? decided.value.steps : undefined;
  const sending = useSend({
    kind,
    employeeId,
    draft: { ...EMPTY, from: today, reason: draft.reason, files: draft.files },
    fix: null,
    details: moneyDetails(kind, draft),
    leaveDays: null,
    returned,
  });
  const locked = sending.write.locked || sending.pending;
  const guard = useNavigationDraft({
    dirty:
      !sending.write.locked &&
      (returned === undefined
        ? hasMoneyWork(draft)
        : JSON.stringify(draft) !== JSON.stringify(baseline)),
    pending: sending.pending || uploads.busy,
    discard: () => setDraft(baseline),
  });
  const change = (patch: Partial<MoneyDraft>) => {
    setDraft((now) => ({ ...now, ...patch }));
    sending.clear();
  };
  const done = (answer: unknown) =>
    guard.settle(() => onSent(sentOf(answer, route)));
  const submit = async () => {
    if (hint !== null || locked || uploads.busy) return;
    const answer = await sending.send();
    if (answer !== null) done(answer);
  };
  const words = expense
    ? t("money.what")
    : setting?.reasonRequired === false
      ? t("reasonOptional")
      : t("reason");
  return (
    <form
      className="max-w-3xl space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {returned === undefined ? (
        <KindPicker
          kinds={kinds}
          value={kind}
          disabled={locked || uploads.busy}
          onChange={(next) => {
            sending.clear();
            onKind(next, draft);
          }}
        />
      ) : null}
      {expense ? (
        <ExpenseFields
          draft={draft}
          categories={categories}
          today={today}
          disabled={locked}
          errorText={reasonOf}
          uploads={{
            busy: uploads.busy,
            at: uploadAt,
            error: uploads.error,
            left: filesLeft,
            add: (line, files) => {
              setUploadAt(line.key);
              void uploads.add(files, filesHeld(draft), (sent) =>
                setDraft((now) => ({
                  ...now,
                  lines: now.lines.map((other) =>
                    other.key === line.key
                      ? { ...other, files: [...other.files, ...sent] }
                      : other,
                  ),
                })),
              );
            },
          }}
          onChange={change}
        />
      ) : rules === null ? null : (
        <AdvanceFields
          draft={draft}
          rules={rules}
          today={today}
          disabled={locked}
          onChange={change}
        />
      )}
      <div className="space-y-1">
        <div className="flex items-end gap-1">
          <Textarea
            aria-label={words}
            placeholder={words}
            value={draft.reason}
            rows={1}
            maxLength={expense ? MAX_TITLE : 1000}
            disabled={locked}
            className={cn(FIELD_LINE, "min-w-0 flex-1 resize-none leading-6")}
            onChange={(event) => change({ reason: event.target.value })}
          />
          {needsFile && !expense ? (
            <AttachButton
              busy={uploads.busy}
              disabled={locked}
              onFiles={(files) => {
                setUploadAt(null);
                void uploads.add(files, filesHeld(draft), (sent) =>
                  setDraft((now) => ({
                    ...now,
                    files: [...now.files, ...sent],
                  })),
                );
              }}
            />
          ) : null}
        </div>
        {needsFile || draft.files.length > 0 ? (
          <FileList
            files={draft.files}
            disabled={locked}
            onChange={(files) => change({ files })}
          />
        ) : null}
        {uploads.error !== null && uploadAt === null ? (
          <p role="alert" className="text-sm leading-6 text-danger">
            {reasonOf(uploads.error)}
          </p>
        ) : null}
      </div>
      <SendPart
        sending={sending}
        hint={hint}
        refused={over || closed}
        ready={!uploads.busy}
        route={route}
        again={returned !== undefined}
        onSent={done}
      />
    </form>
  );
}
