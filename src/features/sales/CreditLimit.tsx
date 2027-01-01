"use client";

/**
 * How much one customer may owe. Only the Price approver reads and sets it, so
 * for anybody else nothing of it is on a page.
 */
import { useMutation } from "convex/react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { readAuthorizationRefusal } from "@/lib/authorization/refusalMessage";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { businessDateIn, formatBusinessDate } from "@/lib/dateFormat";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { ORDER_STEP_PERMISSION } from "../../../convex/model/sales/orders";
import { readSatang, satangText } from "./numbers";
import { LOW, LOW_FIELD } from "./parts";
import { queryValue } from "./queryAnswer";
import { useStepRights } from "./salesAccess";
import { useSavedDraft } from "./useSavedDraft";

const getLimit = typedClientRef(api.sales.creditLimits.get);
type Limit = NonNullable<RefValue<typeof getLimit>>;
/** The largest sum the server takes. */
const MAX_LIMIT = 1_000_000_000_000;

function useLimit(customerId: Id<"customers"> | null) {
  const answer = useQuery_experimental({
    query: getLimit,
    args: customerId ? { customerId } : "skip",
  });
  const limit = queryValue(answer) ?? null;
  return { limit, pending: answer.status === "pending" };
}

/** What the numbers of a limit are, in words. */
function useLimitWords() {
  const t = useTranslations("CreditLimit");
  const locale = useLocale();
  const zone = useWorkspace().organization?.timezone ?? "Asia/Bangkok";
  const value = (satang: number | null) =>
    satang === null ? t("none") : t("baht", { amount: satangText(satang) });
  return {
    value,
    counts: ({ owedSatang, orders, more }: Limit) =>
      t(more ? "countsMore" : "counts", {
        amount: satangText(owedSatang),
        count: orders,
      }),
    change: ({ limitSatang, by, at }: Limit["changes"][number]) =>
      t("changedBy", {
        value: value(limitSatang),
        name: by,
        day: formatBusinessDate(businessDateIn(at, zone), locale, {
          short: true,
        }),
      }),
  };
}

export function CreditLimitDialog({
  customerId,
  name,
  open,
  onOpenChange,
}: {
  readonly customerId: Id<"customers">;
  readonly name: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("CreditLimit");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" closeLabel={t("cancel")}>
        <LimitForm
          customerId={customerId}
          name={name}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function LimitForm({
  customerId,
  name,
  onSaved,
}: {
  readonly customerId: Id<"customers">;
  readonly name: string;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("CreditLimit");
  const id = useId();
  const words = useLimitWords();
  const formatRefusal = useRefusalFormatter();
  const { limit, pending } = useLimit(customerId);
  const save = useMutation(api.sales.creditLimits.set);
  const send = useUnansweredCommand<string>();
  const saved =
    limit?.limitSatang === null || limit === null
      ? ""
      : satangText(limit.limitSatang);
  const typed = useSavedDraft(saved, limit?.version ?? 0);
  const [refusal, setRefusal] = useState<string>();
  const [conflicted, setConflicted] = useState(false);
  const [conflictAt, setConflictAt] = useState<number>();
  if (
    limit !== null &&
    conflictAt !== undefined &&
    limit.version > conflictAt
  ) {
    setConflictAt(undefined);
    typed.keepMine();
  }
  const operation = useAsyncOperation({
    scope: `sales-credit-limit:${customerId}`,
    describeError: () => t("notSaved"),
    navigation: "write",
  });
  const text = typed.value;
  const empty = text.trim() === "";
  const read = empty ? null : readSatang(text);
  const valid = empty || (read !== null && read <= MAX_LIMIT);
  const changed = limit !== null && valid && read !== limit.limitSatang;
  const draft = useNavigationDraft({
    dirty: typed.dirty,
    pending: operation.busy,
    discard: typed.discard,
  });
  const finish = useFinishSaved(draft, operation.busy, onSaved);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed || operation.busy) return;
        const expectedVersion = typed.revision;
        setRefusal(undefined);
        setConflicted(false);
        setConflictAt(undefined);
        void operation.run(
          () =>
            send(
              `${read}:${expectedVersion}`,
              () => crypto.randomUUID(),
              (requestId) =>
                save({
                  requestId,
                  customerId,
                  limitSatang: read,
                  expectedVersion,
                }),
            ),
          (answer) => {
            const denied = readAuthorizationRefusal(answer);
            if (denied)
              setRefusal(
                formatRefusal({
                  ...denied,
                  actionLabel: t("save"),
                  featureLabel: t("title"),
                }),
              );
            else if (answer.ok && answer.value.written) finish();
            else if (
              answer.ok &&
              !answer.value.written &&
              answer.value.error.code === "VERSION_CONFLICT"
            ) {
              setConflicted(true);
              setConflictAt(expectedVersion);
              setRefusal(t("conflict"));
            } else setRefusal(t("notSaved"));
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{name || t("about")}</DialogDescription>
      </DialogHeader>
      {limit === null ? (
        pending ? (
          <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
        ) : (
          <Notice tone="danger" role="alert" title={t("notRead")} />
        )
      ) : (
        <div className="my-4 grid gap-3">
          <p className="text-sm tabular-nums">{words.counts(limit)}</p>
          <FormField
            id={id}
            label={t("field")}
            hint={t("hint")}
            error={valid ? undefined : t("invalid")}
          >
            {(field) => (
              <Input
                {...field}
                inputMode="decimal"
                autoComplete="off"
                className={`${LOW_FIELD} tabular-nums`}
                value={text}
                onChange={(event) => typed.set(event.target.value)}
              />
            )}
          </FormField>
          {limit.changes.length > 0 ? (
            <ul
              aria-label={t("history")}
              className="grid max-h-32 gap-0.5 overflow-y-auto text-xs text-muted"
            >
              {limit.changes.map((change) => (
                <li key={change.at} className="wrap-anywhere">
                  {words.change(change)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">{t("never")}</p>
          )}
        </div>
      )}
      {conflicted && refusal && limit !== null ? (
        <Notice
          layout="inline"
          tone="danger"
          role="alert"
          title={refusal}
          body={words.value(limit.limitSatang)}
        />
      ) : (
        <ErrorNotice message={refusal ?? operation.error} />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={operation.busy}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={!changed}
          pending={operation.busy}
          pendingLabel={t("saving")}
        >
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** On the customer's page, for the Price approver and nobody else. */
export function CustomerCreditLimit({
  customerId,
  name,
}: {
  readonly customerId: string;
  readonly name?: string;
}) {
  const rights = useStepRights(ORDER_STEP_PERMISSION);
  return rights?.has("APPROVE") ? (
    <LimitCard customerId={customerId as Id<"customers">} name={name ?? ""} />
  ) : null;
}

function LimitCard({
  customerId,
  name,
}: {
  readonly customerId: Id<"customers">;
  readonly name: string;
}) {
  const t = useTranslations("CreditLimit");
  const words = useLimitWords();
  const { limit, pending } = useLimit(customerId);
  const [open, setOpen] = useState(false);
  if (limit === null && pending) return null;
  const last = limit?.changes[0];
  return (
    <SectionCard
      title={t("title")}
      data-testid="customer-credit-limit"
      actions={
        limit ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={LOW}
            onClick={() => setOpen(true)}
          >
            {t(limit.limitSatang === null ? "set" : "change")}
          </Button>
        ) : undefined
      }
    >
      {limit === null ? (
        <Notice tone="danger" role="alert" title={t("notRead")} />
      ) : (
        <div className="grid gap-1 text-sm tabular-nums">
          <p className="text-lg font-semibold">
            {words.value(limit.limitSatang)}
          </p>
          <p>{words.counts(limit)}</p>
          {last ? (
            <p className="text-xs wrap-anywhere text-muted">
              {words.change(last)}
            </p>
          ) : null}
        </div>
      )}
      <CreditLimitDialog
        customerId={customerId}
        name={name}
        open={open}
        onOpenChange={setOpen}
      />
    </SectionCard>
  );
}
