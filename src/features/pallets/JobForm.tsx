"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { TextLink } from "@/components/ui/TextLink";
import { CustomerPicker } from "@/features/customers";
import {
  DayField,
  NumberBox,
  PAIR,
  ProductPicker,
  TextLine,
  useProducts,
  useStockCommand,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { JOB_TICKET_CODE_LIMITS } from "../../../convex/model/finishedGoods/jobTicketCodes";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { palletCount } from "../../../convex/model/stock/receiving";
import { JobBlocks } from "./JobBlocks";
import {
  draftOf,
  EMPTY_JOB,
  filled,
  sameDraft,
  type JobDraft,
} from "./jobDraft";

export interface JobFormProps {
  readonly warehouseId: string;
  /** The job to change; without one a new job is added. */
  readonly job: PackJob | undefined;
  readonly onDone: (jobId: string, number: string) => void;
  /** The number is taken: goes to the job that has it. */
  readonly onOpenJob: (jobId: string) => void;
}

/** Adds a job by hand, or changes one. */
export function JobFormDialog({
  open,
  onClose,
  onCloseAutoFocus,
  ...form
}: JobFormProps & {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const completion = useRef<DialogCompletionHandle | null>(null);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      completionRef={completion}
      backPending={saving}
    >
      <DialogContent
        size="sm"
        closeLabel={t("close")}
        showCloseButton={!saving}
        onCloseAutoFocus={onCloseAutoFocus}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t(form.job ? "changeTitle" : "add")}</DialogTitle>
        </DialogHeader>
        {open ? (
          <JobForm
            {...form}
            completion={completion}
            close={onClose}
            saving={saving}
            onSaving={setSaving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function JobForm({
  warehouseId,
  job,
  onDone,
  onOpenJob,
  completion,
  close,
  saving,
  onSaving,
}: JobFormProps & {
  readonly completion: RefObject<DialogCompletionHandle | null>;
  readonly close: () => void;
  /** The dialog can't be left yet, as it last heard. */
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const { products, loading } = useProducts(warehouseId);
  const mayReadCustomers = useCan("customers", "read");
  const [first] = useState(() => (job ? draftOf(job) : EMPTY_JOB));
  const [draft, setDraft] = useState(first);
  const [missing, setMissing] = useState<keyof JobDraft>();
  const create = useStockCommand(packJobRefs.create);
  const change = useStockCommand(packJobRefs.change);
  const command = job ? change : create;
  const { failure, busy } = command;
  const then = useRef<() => void>(() => undefined);
  const guard = useNavigationDraft({
    dirty: !sameDraft(draft, first),
    pending: busy,
    discard: () => setDraft(first),
  });
  useLayoutEffect(() => {
    onSaving(busy);
    return () => onSaving(false);
  }, [busy, onSaving]);
  const leave = useFinishSaved(guard, busy || saving, () =>
    completion.current?.complete(() => {
      close();
      then.current();
    }),
  );
  const set = (part: Partial<JobDraft>) => {
    setDraft((before) => ({ ...before, ...part }));
    setMissing(undefined);
    command.clear();
  };
  const errorOf = (field: keyof JobDraft) =>
    missing === field
      ? t(`needs.${field}`)
      : failure?.field === field
        ? failure.message
        : undefined;
  const product =
    draft.productId === null ? undefined : products.get(draft.productId);
  const unit = product?.unit ?? "";
  const whole = countsWhole(unit);
  const pallets = palletCount(draft.ordered ?? 0, draft.perPallet ?? 0);
  const taken = failure?.code === "JOB_EXISTS" && failure.values?.jobId;

  function submit() {
    const result = filled(draft);
    if ("missing" in result) {
      setMissing(result.missing);
      return;
    }
    const { number } = result.job;
    const done = (jobId: string) => {
      then.current = () => onDone(jobId, number);
      leave();
    };
    if (job)
      change.run(
        { warehouseId, jobId: job.id, rev: job.rev, ...result.job },
        ({ documentId }) => done(documentId),
      );
    else
      create.run({ warehouseId, ...result.job }, ({ documentId }) =>
        done(documentId),
      );
  }

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <TextLine
        code
        label={t("number")}
        value={draft.number}
        maxLength={JOB_TICKET_CODE_LIMITS.factoryOrder}
        error={errorOf("number")}
        onValueChange={(number) => set({ number })}
      />
      {typeof taken === "string" ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-3"
          onClick={() => {
            then.current = () => onOpenJob(taken);
            leave();
          }}
        >
          {t("openIt")}
        </Button>
      ) : null}
      {mayReadCustomers ? (
        <div>
          <CustomerPicker
            label={t("customer")}
            value={draft.customerId}
            unlinkedLabel={t("choose")}
            searchPlaceholder={t("findCustomer")}
            disabled={busy}
            onChange={(customerId) => set({ customerId })}
          />
          <ErrorNotice message={errorOf("customerId") ?? null} />
        </div>
      ) : (
        <Notice tone="warning" title={t("noCustomers")} />
      )}
      <ProductPicker
        label={t("product")}
        products={products}
        loading={loading}
        value={draft.productId}
        error={errorOf("productId")}
        disabled={busy}
        onValueChange={(productId) => {
          const usual =
            productId === null ? undefined : products.get(productId)?.perPallet;
          set({
            productId,
            // What usually goes on a pallet, until somebody types a number.
            ...(draft.perPallet === null && usual !== undefined
              ? { perPallet: usual }
              : {}),
          });
        }}
        missing={
          <TextLink href={`${ROUTES.finishedGoods}/new`}>
            {t("addProduct")}
          </TextLink>
        }
      />
      <div className={PAIR}>
        <NumberBox
          label={t("ordered")}
          value={draft.ordered}
          unit={unit}
          whole={whole}
          error={errorOf("ordered")}
          disabled={busy}
          onChange={(ordered) => set({ ordered })}
        />
        <NumberBox
          label={t("perPallet")}
          value={draft.perPallet}
          unit={unit}
          whole={whole}
          error={errorOf("perPallet")}
          disabled={busy}
          onChange={(perPallet) => set({ perPallet })}
        />
      </div>
      <JobBlocks counts={{ left: 0, here: 0, make: pallets }} />
      <DayField
        label={t("leaves")}
        value={draft.deliveryOn}
        error={errorOf("deliveryOn")}
        onValueChange={(deliveryOn) => set({ deliveryOn })}
      />
      <ErrorNotice
        message={
          failure && !(failure.field && failure.field in draft)
            ? failure.message
            : null
        }
      />
      <DialogFooter>
        <Button type="submit" pending={busy} disabled={!mayReadCustomers}>
          {t(job ? "save" : "add")}
        </Button>
      </DialogFooter>
    </form>
  );
}
