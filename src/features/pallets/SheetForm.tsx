"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { CustomerPicker } from "@/features/customers";
import {
  DayField,
  NumberBox,
  PAIR,
  ProductPicker,
  TextLine,
  useStockCommand,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { packJobRefs } from "@/lib/convex/stockApi";
import { JOB_TICKET_CODE_LIMITS } from "../../../convex/model/finishedGoods/jobTicketCodes";
import { countsWhole } from "../../../convex/model/stock/amounts";
import type { BoardProduct } from "../../../convex/model/stock/board";
import { palletsToMake } from "../../../convex/model/stock/packJobs";
import { CustomerSign } from "./CustomerSign";
import { JobBlocks } from "./JobBlocks";
import { filled, sameDraft, type FilledJob, type JobDraft } from "./jobDraft";
import { SheetMark } from "./SheetMark";
import type { SheetRead } from "./sheetRead";
import { useOnPaper } from "./useOnPaper";

/**
 * The values of a read sheet, to look over and add. Nothing is saved before
 * the tap.
 */
export function SheetForm({
  warehouseId,
  read,
  products,
  today,
  photoAssetId,
  photoPending,
  saving,
  onSaving,
  onDone,
  onOpenJob,
  onSheets,
}: {
  readonly warehouseId: string;
  readonly read: SheetRead;
  readonly products: ReadonlyMap<string, BoardProduct>;
  readonly today: string;
  readonly photoAssetId: string | undefined;
  /** The photo is still on its way: the job waits for it. */
  readonly photoPending: boolean;
  /** The place around the form can't be left yet, as it last heard. */
  readonly saving: boolean;
  readonly onSaving: (saving: boolean) => void;
  readonly onDone: (jobId: string, saved: FilledJob) => void;
  readonly onOpenJob: (jobId: string) => void;
  readonly onSheets: (number: string) => void;
}) {
  const t = useTranslations("PalletsFloor.photo");
  const mayReadCustomers = useCan("customers", "read");
  const [first] = useState(read.draft);
  const [draft, setDraft] = useState(first);
  const [missing, setMissing] = useState<keyof JobDraft>();
  // The list of products is long, so it opens only when it is asked for.
  const [searching, setSearching] = useState(read.productText === "");
  const add = useStockCommand(packJobRefs.addFromPhoto);
  const { failure, busy } = add;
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
  const leave = useFinishSaved(guard, busy || saving, () => then.current());
  const set = (part: Partial<JobDraft>) => {
    setDraft((before) => ({ ...before, ...part }));
    setMissing(undefined);
    add.clear();
  };
  const errorOf = (field: keyof JobDraft) =>
    missing === field
      ? t(`needs.${field}`)
      : failure?.field === field
        ? failure.message
        : undefined;
  /** Only while the value is still as the sheet gave it. */
  const markOf = (field: keyof JobDraft, text?: string) =>
    draft[field] !== first[field]
      ? undefined
      : first[field] === null || first[field] === ""
        ? (text ?? t("mark.notRead"))
        : undefined;
  const productMayWait = draft.productId === null && read.productText !== "";
  const product =
    draft.productId === null ? undefined : products.get(draft.productId);
  const unit = product?.unit ?? "";
  const whole = countsWhole(unit);
  // Without the right to see customers, only the matched one can be saved.
  const stuck = !mayReadCustomers && !read.customer;
  const taken = failure?.code === "JOB_EXISTS" && failure.values?.jobId;
  const onPaper = useOnPaper(failure);

  function submit() {
    const result = filled(draft, productMayWait);
    if ("missing" in result) {
      setMissing(result.missing);
      return;
    }
    const { productId, ...job } = result.job;
    add.run(
      {
        warehouseId,
        ...job,
        ...(draft.productId === null ? {} : { productId }),
        ...(read.productText ? { productText: read.productText } : {}),
        ...(read.barcode.length &&
        read.barcode.length <= JOB_TICKET_CODE_LIMITS.productBarcodeText
          ? { productBarcode: read.barcode }
          : {}),
        ...(read.madeOn ? { madeOn: read.madeOn } : {}),
        ...(photoAssetId ? { photoAssetId } : {}),
      },
      ({ documentId }) => {
        then.current = () => onDone(documentId, result.job);
        leave();
      },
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
      <Marked mark={markOf("number")}>
        <TextLine
          code
          label={t("number")}
          value={draft.number}
          maxLength={JOB_TICKET_CODE_LIMITS.factoryOrder}
          error={errorOf("number")}
          onValueChange={(number) => set({ number })}
        />
      </Marked>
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
          onClick={() => {
            then.current = () => onSheets(onPaper);
            leave();
          }}
        >
          {t("toPallets")}
        </Button>
      ) : null}
      <Marked
        mark={
          markOf("deliveryOn") ??
          (draft.deliveryOn && draft.deliveryOn < today
            ? t("mark.dayPassed")
            : undefined)
        }
      >
        <DayField
          label={t("leaves")}
          value={draft.deliveryOn}
          error={errorOf("deliveryOn")}
          onValueChange={(deliveryOn) => set({ deliveryOn })}
        />
      </Marked>
      <Marked
        mark={
          draft.productId !== null || !read.productText
            ? markOf("productId")
            : searching
              ? t("mark.leftForOffice", { text: read.productText })
              : t("mark.officeChooses")
        }
      >
        {draft.productId === null && !searching ? (
          <div>
            <p className="text-xs leading-[1.125rem] font-medium">
              {t("product")}
            </p>
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 text-sm leading-6 wrap-anywhere">
                {read.productText}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSearching(true)}
              >
                <Search aria-hidden="true" />
                {t("findProduct")}
              </Button>
            </div>
          </div>
        ) : (
          <ProductPicker
            label={t("product")}
            products={products}
            loading={false}
            value={draft.productId}
            only={({ inactive }) => !inactive}
            error={errorOf("productId")}
            disabled={busy}
            onValueChange={(productId) => {
              // "Change" asks for the list again.
              setSearching(true);
              const usual =
                productId === null
                  ? undefined
                  : products.get(productId)?.perPallet;
              set({
                productId,
                ...(draft.perPallet === null && usual !== undefined
                  ? { perPallet: usual }
                  : {}),
              });
            }}
          />
        )}
      </Marked>
      <Marked
        mark={markOf(
          "customerId",
          read.customerText
            ? t("mark.sheetSays", { text: read.customerText })
            : undefined,
        )}
      >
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
        ) : read.customer ? (
          <div>
            <p className="text-xs leading-[1.125rem] font-medium">
              {t("customer")}
            </p>
            <p className="text-sm leading-6 wrap-anywhere">
              <CustomerSign customer={read.customer} className="mr-1.5" />
              {read.customer.name}
            </p>
          </div>
        ) : (
          <Notice tone="warning" title={t("askOffice")} />
        )}
      </Marked>
      <div className={PAIR}>
        <Marked mark={markOf("ordered")}>
          <NumberBox
            label={t("ordered")}
            value={draft.ordered}
            unit={unit}
            whole={whole}
            error={errorOf("ordered")}
            disabled={busy}
            onChange={(ordered) => set({ ordered })}
          />
        </Marked>
        <Marked
          mark={
            markOf("perPallet") ??
            (read.usualPerPallet && draft.perPallet === first.perPallet
              ? t("mark.usual")
              : undefined)
          }
        >
          <NumberBox
            label={t("perPallet")}
            value={draft.perPallet}
            unit={unit}
            whole={whole}
            error={errorOf("perPallet")}
            disabled={busy}
            onChange={(perPallet) => set({ perPallet })}
          />
        </Marked>
      </div>
      <JobBlocks
        counts={{
          left: 0,
          here: 0,
          make: palletsToMake({
            ordered: draft.ordered ?? 0,
            perPallet: draft.perPallet ?? 0,
            left: 0,
            here: 0,
          }),
        }}
      />
      <ErrorNotice
        message={
          failure && !(failure.field && failure.field in draft)
            ? failure.message
            : null
        }
      />
      <Button
        type="submit"
        className="h-14 w-full text-lg"
        pending={busy || photoPending}
        disabled={stuck}
      >
        {t("add")}
      </Button>
    </form>
  );
}

function Marked({
  mark,
  children,
}: {
  readonly mark: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      {children}
      <SheetMark text={mark} />
    </div>
  );
}
