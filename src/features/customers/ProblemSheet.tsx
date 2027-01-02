"use client";

import { Banknote, MessageCircle, Pencil, Send, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { ProblemFix } from "../../../convex/model/customers/problems";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { TextLink } from "@/components/ui/TextLink";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useMutation, useQuery } from "@/lib/convex/react";
import { customerPath, ROUTES } from "@/lib/navigation";
import {
  CustomerRecordSheet,
  RecordForm,
  type RecordSheetControl,
} from "./CustomerRecordSheet";
import { answered, type Problem } from "./customerRecords";
import { keptWords } from "./problemDraft";
import { ProblemForm } from "./ProblemForm";
import {
  Choices,
  OnlyTheStart,
  PhotoList,
  SavedChatPhotos,
  SavedPhotos,
} from "./ProblemParts";
import { useCustomerCommand } from "./useCustomerCommand";

/** What is done most often; anything else is written down. */
const SHORTCUTS = [
  { value: "SENT_AGAIN", icon: Send },
  { value: "TOOK_BACK", icon: Undo2 },
  { value: "MONEY_BACK", icon: Banknote },
  { value: "EXPLAINED", icon: MessageCircle },
] as const;

/** One problem: what the customer said, who looks after it, what was done. */
export function ProblemSheet({
  control,
  problemId,
  ofCustomer = false,
}: {
  readonly control: RecordSheetControl;
  /** Kept after closing, so the panel can finish closing. */
  readonly problemId: string | null;
  /** On the customer's own page, which needs no way to the customer. */
  readonly ofCustomer?: boolean;
}) {
  const t = useTranslations("CustomerProblems");
  const pieces = usePieces();
  const canEdit = useCan("customers", "update");
  const outcome = useQuery(
    api.customers.problems.get,
    control.open && problemId !== null ? { problemId } : "skip",
  );
  const id = useId().replaceAll(":", "");
  // The editor is a step over what was read: Back returns to it. What is typed
  // there is the panel's too, so leaving the step or the panel asks about it.
  const editing = useWorkflowStep(
    `overlay${id}Edit`,
    `foreground:${id}`,
    control.open && canEdit,
    undefined,
    { priority: 101 },
  );
  const problem = answered(outcome);
  // Also when somebody finishes it meanwhile: what is typed here stays.
  const edits = editing.active && problem !== undefined;
  return (
    <CustomerRecordSheet
      {...control}
      draftScope={id}
      // The step goes first, or its entry would keep the panel open.
      onOpenChange={(open) => {
        if (!open && editing.active)
          editing.complete(() => control.onOpenChange(false));
        else control.onOpenChange(open);
      }}
      title={
        edits
          ? t("edit")
          : problem
            ? [
                t(`kinds.${problem.kind}`),
                problem.quantity && pieces(problem.quantity),
              ]
                .filter(Boolean)
                .join(" · ")
            : t("problem")
      }
    >
      {outcome === undefined ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      ) : !outcome.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      ) : !problem ? (
        <EmptyState title={t("gone")} />
      ) : edits ? (
        <ProblemForm
          key={problem.problemId}
          problem={problem}
          onCancel={() => editing.back()}
          finish={() => editing.complete(() => {})}
        />
      ) : (
        <OpenOrDone
          key={problem.problemId}
          problem={problem}
          canEdit={canEdit}
          ofCustomer={ofCustomer}
          onEdit={problem.customer.archived ? undefined : () => editing.enter()}
        />
      )}
    </CustomerRecordSheet>
  );
}

export function usePieces() {
  const t = useTranslations("CustomerProblems");
  return (count: number) => t("pieces", { count });
}

function OpenOrDone({
  problem,
  canEdit,
  ofCustomer,
  onEdit,
}: {
  readonly problem: Problem;
  readonly canEdit: boolean;
  readonly ofCustomer: boolean;
  readonly onEdit: (() => void) | undefined;
}) {
  // What is being typed stays when somebody else finishes it meanwhile, and
  // the panel keeps its form while it closes after a save.
  const [shown, setShown] = useState(problem.status);
  if (shown === "DONE" && problem.status === "OPEN") setShown("OPEN");
  const details = <Details problem={problem} ofCustomer={ofCustomer} />;
  if (!canEdit)
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {details}
        <WithWhom problem={problem} />
        <WhatWasDone problem={problem} />
      </div>
    );
  return shown === "OPEN" ? (
    <FinishForm
      problem={problem}
      onEdit={onEdit}
      onShowLatest={() => setShown(problem.status)}
    >
      {details}
    </FinishForm>
  ) : (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <WhatWasDone problem={problem} />
      {details}
      <Reopen problem={problem} />
    </div>
  );
}

/** What the customer said, with the photos and the facts. */
function Details({
  problem,
  ofCustomer,
}: {
  readonly problem: Problem;
  readonly ofCustomer: boolean;
}) {
  const t = useTranslations("CustomerProblems");
  const form = useTranslations("CustomerProblems.form");
  const date = useBusinessDateText();
  const { customer, jobs, products } = problem;
  const facts: readonly (readonly [string, string, ReactNode])[] = [
    [
      "jobs",
      form("jobs"),
      jobs.length ? <span className="font-mono">{jobs.join(", ")}</span> : null,
    ],
    [
      "products",
      form("products"),
      products.map(({ name }) => name ?? form("otherProduct")).join(", "),
    ],
    [
      "received",
      form("receivedOn"),
      problem.createdBy
        ? t("savedBy", {
            date: date(problem.receivedOn),
            name: problem.createdBy,
          })
        : date(problem.receivedOn),
    ],
  ];
  return (
    <>
      {ofCustomer ? null : (
        <TextLink
          href={customerPath(customer.customerId)}
          className="-my-2 text-base dense:my-0"
        >
          {customer.name}
        </TextLink>
      )}
      <blockquote className="border-l-[3px] border-border-strong/40 pl-3 text-base wrap-anywhere whitespace-pre-line">
        {problem.words}
      </blockquote>
      {problem.chatPhotos.length + problem.files.length > 0 ? (
        <PhotoList>
          <SavedChatPhotos problem={problem} />
          <SavedPhotos
            files={problem.files}
            before={problem.chatPhotos.length}
          />
        </PhotoList>
      ) : null}
      {problem.chatId ? (
        <TextLink
          href={`${ROUTES.customerLine}?${new URLSearchParams({ chat: problem.chatId })}`}
        >
          {t("openChat")}
        </TextLink>
      ) : null}
      <DescriptionList
        items={facts.flatMap(([id, label, value]) =>
          value ? [{ id, label, value }] : [],
        )}
      />
    </>
  );
}

/** Names the one person, or says that somebody else has to take it. */
function WithWhom({ problem }: { readonly problem: Problem }) {
  const t = useTranslations("CustomerProblems");
  const { responsible, status } = problem;
  if (status === "DONE") return null;
  return responsible.left ? (
    <Notice tone="warning" title={t("left")} />
  ) : (
    <p className="text-sm">
      <span className="text-muted">{t("with")}</span>{" "}
      <span className="font-medium">
        {responsible.isMe ? t("you") : (responsible.name ?? t("noName"))}
      </span>
    </p>
  );
}

/** Choosing a name passes it on at once; whoever gets it can pass it back. */
function PassOn({ problem }: { readonly problem: Problem }) {
  const t = useTranslations("CustomerProblems");
  // To the half hour, so everybody who asks gets the same answer.
  const [at] = useState(() => Math.floor(Date.now() / 1_800_000) * 1_800_000);
  const found = answered(useQuery(api.customers.problems.people, { at }));
  const passOn = useMutation(api.customers.problems.passOn);
  const command = useCustomerCommand(`problem:${problem.problemId}:passOn`);
  const { responsible } = problem;
  const people = [...(found?.people ?? [])].sort(
    (a, b) =>
      Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name, "th"),
  );
  const named = people.some(({ userId }) => userId === responsible.userId);
  return (
    <div className="space-y-2">
      {responsible.left ? <Notice tone="warning" title={t("left")} /> : null}
      <FormSelect
        label={t("with")}
        placeholder={t("choosePerson")}
        emptyLabel={t("choosePerson")}
        value={responsible.left ? "" : responsible.userId}
        disabled={command.busy || found === undefined}
        onValueChange={(userId) => {
          if (!userId || userId === responsible.userId) return;
          const args = {
            problemId: problem.problemId,
            expectedVersion: problem.version,
            userId: userId as Id<"users">,
          };
          command.run(
            args,
            (requestId) => passOn({ ...args, requestId }),
            () => {},
          );
        }}
        options={[
          ...(named || responsible.left
            ? []
            : [
                {
                  value: responsible.userId,
                  label: responsible.isMe
                    ? t("you")
                    : (responsible.name ?? t("noName")),
                },
              ]),
          ...people.map(({ userId, name, isMe }) => ({
            value: userId,
            label: isMe ? t("me", { name }) : name,
          })),
        ]}
      />
      <ErrorNotice message={command.failure?.message ?? null} />
    </div>
  );
}

function FinishForm({
  problem,
  onEdit,
  onShowLatest,
  children,
}: {
  readonly problem: Problem;
  readonly onEdit: (() => void) | undefined;
  readonly onShowLatest: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("CustomerProblems");
  const id = useId();
  const finish = useMutation(api.customers.problems.finish);
  const command = useCustomerCommand(`problem:${problem.problemId}:finish`);
  const [what, setWhat] = useState<ProblemFix | null>(null);
  const [{ words, cut }, setWords] = useState(() => keptWords(""));
  const isDone = problem.status === "DONE";
  const dirty = what !== null || words.trim() !== "";
  return (
    <RecordForm
      dirty={dirty}
      discard={() => {
        setWhat(null);
        setWords(keptWords(""));
      }}
      command={command}
      // While it is open there is nothing newer: all of it is shown live.
      {...(isDone ? { latest: { hasNewer: true, load: onShowLatest } } : {})}
      submitLabel={t("done")}
      cancelLabel={t("close")}
      {...(onEdit
        ? {
            secondary: (
              <Button type="button" variant="ghost" onClick={onEdit}>
                <Pencil aria-hidden="true" />
                {t("edit")}
              </Button>
            ),
          }
        : {})}
      onSubmit={(done) => {
        const args = {
          problemId: problem.problemId,
          expectedVersion: problem.version,
          what: what ?? ("OTHER" as const),
          ...(words.trim() ? { words } : {}),
        };
        command.run(args, (requestId) => finish({ ...args, requestId }), done);
      }}
    >
      {children}
      {isDone ? null : <PassOn problem={problem} />}
      <WhatWasDone problem={problem} />
      <div className="space-y-3 border-t border-border pt-4">
        <Choices
          label={t("whatWeDid")}
          value={what}
          onChoose={setWhat}
          options={SHORTCUTS.map(({ value, icon }) => ({
            value,
            icon,
            label: t(`fixes.${value}`),
          }))}
        />
        <FormField
          id={`${id}-words`}
          label={t("fixWords")}
          srOnlyLabel
          hint={cut ? <OnlyTheStart /> : undefined}
          error={
            command.failure?.field === "words"
              ? t("form.fieldErrors.words")
              : undefined
          }
        >
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              placeholder={t("fixWords")}
              value={words}
              onChange={(event) => setWords(keptWords(event.target.value))}
            />
          )}
        </FormField>
      </div>
    </RecordForm>
  );
}

/** What was done, or what was tried before it was opened again. */
function WhatWasDone({ problem }: { readonly problem: Problem }) {
  const t = useTranslations("CustomerProblems");
  const format = useFormatter();
  const { done, status } = problem;
  if (!done) return null;
  const day = format.dateTime(new Date(done.at), { dateStyle: "medium" });
  const what = done.what === "OTHER" ? undefined : t(`fixes.${done.what}`);
  return (
    <Notice
      tone={status === "DONE" ? "success" : "neutral"}
      title={
        status === "DONE"
          ? (what ?? t("isDone"))
          : [t("triedBefore"), what].filter(Boolean).join(": ")
      }
      body={[
        done.words,
        done.by ? t("doneBy", { date: day, name: done.by }) : day,
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  );
}

function Reopen({ problem }: { readonly problem: Problem }) {
  const t = useTranslations("CustomerProblems");
  const reopen = useMutation(api.customers.problems.reopen);
  const command = useCustomerCommand(`problem:${problem.problemId}:reopen`);
  const args = {
    problemId: problem.problemId,
    expectedVersion: problem.version,
  };
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        pending={command.busy}
        onClick={() =>
          command.run(
            args,
            (requestId) => reopen({ ...args, requestId }),
            () => {},
          )
        }
      >
        <Undo2 aria-hidden="true" />
        {t("reopen")}
      </Button>
      <ErrorNotice message={command.failure?.message ?? null} />
    </div>
  );
}
