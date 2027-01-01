"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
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
import { ErrorNotice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { useQuery_experimental } from "@/lib/convex/react";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import { bpsText, readBps } from "./numbers";
import { LOW, LOW_FIELD } from "./parts";
import { firstName, useRoundedNow } from "./salesAccess";
import { salesRefs, salesWrites } from "./salesApi";

/** Under how much profit a price needs a yes: only the approver sets it. */
export function LimitSetting() {
  const t = useTranslations("Sales.limit");
  const at = useRoundedNow();
  const answer = useQuery_experimental({
    query: salesRefs.limit,
    args: { at },
  });
  const [open, setOpen] = useState(false);
  if (answer.status !== "success" || !answer.data.ok) return null;
  const { lowPriceBps, mineBps, lowered, version } = answer.data.value;
  // Somebody else's yes to a lower limit is saving it, as it is or changed.
  const waitsForMe = lowered !== undefined && !lowered.mine;
  const note = waitsForMe
    ? t("theirs", {
        name: firstName(lowered.by),
        percent: bpsText(lowered.fromBps),
      })
    : mineBps === lowPriceBps
      ? null
      : t("yours", { percent: bpsText(mineBps) });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
      <div className="min-w-0 flex-1">
        <p>{t("now", { percent: bpsText(lowPriceBps) })}</p>
        {note ? <p className="text-xs text-muted">{note}</p> : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        className={LOW}
        onClick={() => setOpen(true)}
      >
        {t("change")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm" closeLabel={t("cancel")}>
          <LimitForm
            bps={lowPriceBps}
            version={version}
            maySaveSame={waitsForMe}
            onSaved={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LimitForm({
  bps,
  version,
  maySaveSame,
  onSaved,
}: {
  readonly bps: number;
  readonly version: number;
  readonly maySaveSame: boolean;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Sales.limit");
  const id = useId();
  const save = useMutation(salesWrites.saveLimit);
  const send = useUnansweredCommand<string>();
  const [typed, setTyped] = useState<string>();
  const [refusal, setRefusal] = useState<string>();
  const operation = useAsyncOperation({
    scope: "sales-limit",
    describeError: () => t("notSaved"),
    navigation: "write",
  });
  const text = typed ?? bpsText(bps);
  const read = readBps(text);
  const valid = read !== null && read < WHOLE_BPS;
  const draft = useNavigationDraft({
    dirty: typed !== undefined,
    pending: operation.busy,
    discard: () => setTyped(undefined),
  });
  const finish = useFinishSaved(draft, operation.busy, onSaved);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || operation.busy) return;
        setRefusal(undefined);
        void operation.run(
          () =>
            send(
              `${read}:${version}`,
              () => crypto.randomUUID(),
              (requestId) =>
                save({
                  requestId,
                  lowPriceBps: read,
                  expectedVersion: version,
                }),
            ),
          (answer) => {
            if (answer.ok && answer.value.written) finish();
            else setRefusal(t("notSaved"));
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("body")}</DialogDescription>
      </DialogHeader>
      <FormField
        id={id}
        label={t("field")}
        className="my-4"
        error={valid ? undefined : t("invalid")}
      >
        {(field) => (
          <Input
            {...field}
            inputMode="decimal"
            autoComplete="off"
            className={LOW_FIELD}
            value={text}
            onChange={(event) => setTyped(event.target.value)}
          />
        )}
      </FormField>
      <ErrorNotice message={refusal ?? operation.error} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={operation.busy}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={!valid || (typed === undefined && !maySaveSame)}
          pending={operation.busy}
          pendingLabel={t("saving")}
        >
          {t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
