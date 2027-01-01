"use client";

import { Camera, FileUp } from "lucide-react";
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
import { IconButton } from "@/components/ui/IconButton";
import { Segmented } from "@/components/ui/Segmented";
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
import { useRouter } from "@/i18n/navigation";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate } from "@/lib/navigationGuard";
import { oldSheetsPath } from "@/lib/storageMapPaths";
import { JOB_TICKET_CODE_LIMITS } from "../../../convex/model/finishedGoods/jobTicketCodes";
import { countsWhole } from "../../../convex/model/stock/amounts";
import { palletsToMake } from "../../../convex/model/stock/packJobs";
import { JobBlocks } from "./JobBlocks";
import {
  changedFrom,
  draftOf,
  EMPTY_JOB,
  filled,
  sameDraft,
  type FilledJob,
  type JobDraft,
  type OfficeDraft,
} from "./jobDraft";
import { JobPhoto, useMayPhotograph } from "./JobPhoto";
import { SheetMark } from "./SheetMark";
import { useOnPaper } from "./useOnPaper";
import { useOrderRight } from "./useOrderRight";
import type { Said } from "./useJobActions";

/** Jobs that share a pallet and got another customer in one change. */
interface ChangedTogether {
  /** Their numbers, that of the form first. */
  readonly numbers: string;
  /** What puts them all back, as `Said` takes it. */
  readonly undo: NonNullable<Said["undo"]> | undefined;
}

export interface JobFormProps {
  readonly warehouseId: string;
  /** The job to change; without one a new job is added. */
  readonly job: PackJob | undefined;
  readonly onDone: (
    jobId: string,
    saved: FilledJob<string | null>,
    all?: ChangedTogether,
  ) => void;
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
  const [taking, setTaking] = useState(false);
  const mayPhotograph = useMayPhotograph();
  const router = useRouter();
  const toSheets = (number: string) =>
    guardedNavigate(() => router.push(oldSheetsPath(number)));
  if (!open && taking) setTaking(false);
  const leave = (then: () => void) =>
    completion.current?.complete(() => {
      onClose();
      then();
    });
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
        {open && !form.job && !taking ? (
          // Other ways to add jobs than typing one.
          <div className="flex gap-2 justify-self-start">
            {mayPhotograph ? (
              <IconButton
                label={t("fromPhoto")}
                onClick={() => setTaking(true)}
              >
                <Camera aria-hidden="true" />
              </IconButton>
            ) : null}
            <IconButton
              label={t("fromFile")}
              disabled={saving}
              onClick={() => leave(() => router.push(ROUTES.palletJobImport))}
            >
              <FileUp aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
        {open && taking ? (
          <JobPhoto
            warehouseId={form.warehouseId}
            saving={saving}
            onSaving={setSaving}
            onDone={(jobId, saved) => leave(() => form.onDone(jobId, saved))}
            onOpenJob={(jobId) => leave(() => form.onOpenJob(jobId))}
            onSheets={(number) => leave(() => toSheets(number))}
            onType={() => setTaking(false)}
            bar="sticky"
          />
        ) : open ? (
          <JobForm
            {...form}
            onSheets={toSheets}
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
  onSheets,
  completion,
  close,
  saving,
  onSaving,
}: JobFormProps & {
  /** The job is on paper sheets: goes to where they become pallets. */
  readonly onSheets: (number: string) => void;
  readonly completion: RefObject<DialogCompletionHandle | null>;
  readonly close: () => void;
  /** The dialog can't be left yet, as it last heard. */
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const { products, loading } = useProducts(warehouseId);
  const mayReadCustomers = useCan("customers", "read");
  const [first] = useState<OfficeDraft>(() => (job ? draftOf(job) : EMPTY_JOB));
  /** The day that was there before "later", for whoever changes their mind. */
  const [lastDay, setLastDay] = useState(first.deliveryOn ?? "");
  const [draft, setDraft] = useState(first);
  /** "Later" is a choice for a job that has no day, or with a part in orders. */
  const mayBeLater = useOrderRight() || first.deliveryOn === null;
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
  const set = (part: Partial<OfficeDraft>) => {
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
  /** Shown, not asked: the pallets have it on them, or no right to choose. */
  const fixed: { readonly [Field in keyof JobDraft]?: string } = {
    ...(job?.started
      ? { number: job.number, productId: job.product.name }
      : {}),
    ...(job && !mayReadCustomers ? { customerId: job.customer.name } : {}),
  };
  const taken = failure?.code === "JOB_EXISTS" && failure.values?.jobId;
  const onPaper = useOnPaper(failure);
  /** Jobs on the same pallets: they go to the new customer with it, or none. */
  const sharing =
    failure?.code === "JOB_SHARES_A_PALLET" ? failure.values : undefined;

  /** A job from a photo may go on without its product for now. */
  const mayWait = job !== undefined && !job.product.productId;
  function submit(also?: typeof sharing) {
    const result = filled(draft, mayWait && draft.productId === null);
    if ("missing" in result) {
      setMissing(result.missing);
      return;
    }
    const done = (jobId: string) => {
      then.current = () => onDone(jobId, result.job);
      leave();
    };
    // Null is no product yet: nothing is sent, and it stays so.
    const changed = {
      ...result.job,
      productId: result.job.productId ?? undefined,
    };
    if (job && also) {
      const together = String(also.together).split(" ");
      change.run(
        { warehouseId, jobId: job.id, rev: job.rev, ...changed, together },
        ({ documentId, rev }) => {
          then.current = () =>
            onDone(documentId, result.job, {
              numbers: `${result.job.number}, ${also.others}`,
              undo:
                rev === undefined
                  ? undefined
                  : {
                      jobId: job.id,
                      number: job.number,
                      rev,
                      set: { ...changedFrom(first, draft), together },
                    },
            });
          leave();
        },
      );
    } else if (job)
      change.run(
        { warehouseId, jobId: job.id, rev: job.rev, ...changed },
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
      {fixed.number ? (
        <Fixed label={t("number")}>{fixed.number}</Fixed>
      ) : (
        <TextLine
          code
          label={t("number")}
          value={draft.number}
          maxLength={JOB_TICKET_CODE_LIMITS.factoryOrder}
          error={errorOf("number")}
          onValueChange={(number) => set({ number })}
        />
      )}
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
      {onPaper ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            then.current = () => onSheets(onPaper);
            leave();
          }}
        >
          {t("openSheets")}
        </Button>
      ) : null}
      {fixed.customerId ? (
        <Fixed label={t("customer")}>{fixed.customerId}</Fixed>
      ) : mayReadCustomers ? (
        <div>
          <CustomerPicker
            label={t("customer")}
            value={draft.customerId}
            unlinkedLabel={t("choose")}
            searchPlaceholder={t("findCustomer")}
            disabled={busy}
            onChange={(customerId) => set({ customerId })}
          />
          {sharing && failure ? (
            <Notice
              tone="warning"
              role="alert"
              className="mt-2"
              title={failure.message}
              action={
                <Button type="button" size="sm" onClick={() => submit(sharing)}>
                  {t("changeAll", { jobs: Number(sharing.jobs) })}
                </Button>
              }
            />
          ) : (
            <ErrorNotice message={errorOf("customerId") ?? null} />
          )}
        </div>
      ) : (
        <Notice tone="warning" title={t("noCustomers")} />
      )}
      {fixed.productId ? (
        <Fixed label={t("product")}>{fixed.productId}</Fixed>
      ) : (
        <ProductPicker
          label={t("product")}
          products={products}
          loading={loading}
          value={draft.productId}
          only={({ inactive }) => !inactive}
          error={errorOf("productId")}
          disabled={busy}
          onValueChange={(productId) => {
            const usual =
              productId === null
                ? undefined
                : products.get(productId)?.perPallet;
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
      )}
      {job?.productText && draft.productId === null ? (
        <SheetMark text={t("sheetSays", { text: job.productText })} />
      ) : null}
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
      <JobBlocks
        counts={{
          left: job?.palletsLeft ?? 0,
          here: job?.palletsHere ?? 0,
          make: palletsToMake({
            ordered: draft.ordered ?? 0,
            perPallet: draft.perPallet ?? 0,
            left: job?.left ?? 0,
            here: job?.here ?? 0,
          }),
        }}
      />
      <div className="space-y-2">
        {mayBeLater ? (
          <Segmented
            fill
            label={t("when")}
            value={draft.deliveryOn === null ? "later" : "onDay"}
            disabled={busy}
            options={[
              { value: "onDay", label: t("onDay") },
              { value: "later", label: t("later") },
            ]}
            onValueChange={(when) => {
              if (when === "later") setLastDay(draft.deliveryOn ?? "");
              set({ deliveryOn: when === "later" ? null : lastDay });
            }}
          />
        ) : null}
        {draft.deliveryOn === null ? (
          <ErrorNotice message={errorOf("deliveryOn") ?? null} />
        ) : (
          <DayField
            label={t("leaves")}
            value={draft.deliveryOn}
            error={errorOf("deliveryOn")}
            onValueChange={(deliveryOn) => set({ deliveryOn })}
          />
        )}
      </div>
      <ErrorNotice
        message={
          failure &&
          !(
            failure.field &&
            failure.field in draft &&
            !(failure.field in fixed)
          )
            ? failure.message
            : null
        }
      />
      <DialogFooter>
        <Button
          type="submit"
          pending={busy}
          disabled={!job && !mayReadCustomers}
        >
          {t(job ? "save" : "add")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What cannot be changed, where its field would be. */
function Fixed({
  label,
  children,
}: {
  readonly label: string;
  readonly children: string;
}) {
  return (
    <div>
      <p className="text-xs leading-[1.125rem] font-medium">{label}</p>
      <p className="text-sm leading-6 wrap-anywhere">{children}</p>
    </div>
  );
}
