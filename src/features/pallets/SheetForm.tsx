"use client";

import { Search, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { CustomerPicker } from "@/features/customers";
import {
  DayField,
  NumberBox,
  PAIR,
  ProductPicker,
  TextLine,
  useStockCommand,
} from "@/features/storageKit";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { packJobRefs } from "@/lib/convex/stockApi";
import { JOB_TICKET_CODE_LIMITS } from "../../../convex/model/finishedGoods/jobTicketCodes";
import { countsWhole } from "../../../convex/model/stock/amounts";
import type { BoardProduct } from "../../../convex/model/stock/board";
import { palletsToMake } from "../../../convex/model/stock/packJobs";
import { CustomerSign } from "./CustomerSign";
import { JobBlocks } from "./JobBlocks";
import { IsItThis } from "./IsItThis";
import { filled, type FilledJob, type JobDraft } from "./jobDraft";
import { SheetLine } from "./SheetLine";
import { SheetMark } from "./SheetMark";
import type { SheetRead } from "./sheetRead";
import { useDayWords } from "./useDayWords";
import { useOnPaper } from "./useOnPaper";

/**
 * The values of a read sheet, to look over and add: one line each, and a field
 * only where a value is missing, marked or tapped. Nothing is saved before the
 * tap.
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
  numberWrong = false,
  bar,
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
  /** The job of this number is here: the number is what was misread. */
  readonly numberWrong?: boolean;
  /** How "Add job" stays at the bottom: of the page, or of a dialog. */
  readonly bar: "sticky" | "responsive";
}) {
  const t = useTranslations("PalletsFloor.photo");
  const mayReadCustomers = useCan("customers", "read");
  const [first] = useState(read.draft);
  const [draft, setDraft] = useState(first);
  const [missing, setMissing] = useState<keyof JobDraft>();
  // A list is long, so it opens only when it is asked for.
  const [searching, setSearching] = useState(read.productText === "");
  const [finding, setFinding] = useState(read.customerText === "");
  // A field that was opened stays open.
  const [opened, setOpened] = useState<ReadonlySet<Field>>(
    () => new Set(numberWrong ? ["number"] : []),
  );
  /** The field to put the cursor in, once it is on the screen. */
  const focusOn = useRef<Field | undefined>(numberWrong ? "number" : undefined);
  const [madeOn, setMadeOn] = useState(read.madeOn);
  const form = useRef<HTMLFormElement>(null);
  const add = useStockCommand(packJobRefs.addFromPhoto);
  const { failure, busy } = add;
  const then = useRef<() => void>(() => undefined);
  // The reading cost something, so leaving asks also when nothing was typed.
  const guard = useNavigationDraft({
    dirty: true,
    pending: busy,
    discard: () => setDraft(first),
  });
  useLayoutEffect(() => {
    onSaving(busy);
    return () => onSaving(false);
  }, [busy, onSaving]);
  const leave = useFinishSaved(guard, busy || saving, () => then.current());
  useEffect(() => {
    if (!focusOn.current) return;
    form.current
      ?.querySelector<HTMLElement>(
        `[data-field="${focusOn.current}"] :is(input, button)`,
      )
      ?.focus();
    focusOn.current = undefined;
  });
  const open = (field: Field) => {
    setOpened((before) => new Set(before).add(field));
    focusOn.current = field;
  };
  const set = (part: Partial<JobDraft>) => {
    setOpened((before) => {
      const after = new Set(before);
      for (const key of Object.keys(part) as (keyof JobDraft)[])
        after.add(fieldOf(key));
      return after;
    });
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
  const format = useFormatter();
  const choose = (productId: string | null) => {
    const perPallet =
      productId === null ? undefined : products.get(productId)?.perPallet;
    set({
      productId,
      ...(draft.perPallet === null && perPallet !== undefined
        ? { perPallet }
        : {}),
    });
  };
  // Without the right to see customers, only the matched one can be saved.
  const stuck = !mayReadCustomers && !read.customer;
  const taken = failure?.code === "JOB_EXISTS" && failure.values?.jobId;
  const onPaper = useOnPaper(failure);
  const { full } = useDayWords();
  const dayMonth = useBusinessDateText({ day: "numeric", month: "short" });
  const passed = draft.deliveryOn !== "" && draft.deliveryOn < today;
  const moreThanJob =
    draft.ordered !== null &&
    draft.perPallet !== null &&
    draft.perPallet > draft.ordered;
  const usual = read.usualPerPallet && draft.perPallet === first.perPallet;
  const pallets = palletsToMake({
    ordered: draft.ordered ?? 0,
    perPallet: draft.perPallet ?? 0,
    left: 0,
    here: 0,
  });
  /** A field in place of its line: missing, marked, refused or tapped. */
  const shows = {
    number: opened.has("number") || !first.number || !!errorOf("number"),
    deliveryOn:
      opened.has("deliveryOn") ||
      !first.deliveryOn ||
      first.deliveryOn < today ||
      !!errorOf("deliveryOn"),
    pieces:
      opened.has("pieces") ||
      first.ordered === null ||
      first.perPallet === null ||
      read.usualPerPallet ||
      first.perPallet > first.ordered ||
      !!errorOf("ordered") ||
      !!errorOf("perPallet"),
    product: opened.has("productId") || !!errorOf("productId"),
    customer: opened.has("customerId") || !!errorOf("customerId"),
  };
  const chosen =
    draft.customerId && draft.customerId === read.customer?.id
      ? read.customer
      : null;

  function submit() {
    // Also Enter: the job waits for its photo, and one save is enough.
    if (photoPending || busy || saving || stuck) return;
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
        ...(madeOn ? { madeOn } : {}),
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
      ref={form}
      noValidate
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div data-field="number">
        {shows.number ? (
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
        ) : (
          <SheetLine label={t("number")} onOpen={() => open("number")}>
            {draft.number}
          </SheetLine>
        )}
      </div>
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
      <div data-field="deliveryOn">
        {shows.deliveryOn ? (
          <Marked
            mark={
              markOf("deliveryOn") ?? (passed ? t("mark.dayPassed") : undefined)
            }
          >
            <DayField
              label={t("leaves")}
              value={draft.deliveryOn}
              error={errorOf("deliveryOn")}
              onValueChange={(deliveryOn) => set({ deliveryOn })}
            />
          </Marked>
        ) : (
          <SheetLine label={t("leaves")} onOpen={() => open("deliveryOn")}>
            {full(draft.deliveryOn)}
          </SheetLine>
        )}
      </div>
      <div data-field="productId">
        {draft.productId !== null && !shows.product ? (
          <SheetLine label={t("product")} onOpen={() => open("productId")}>
            {product?.name}
          </SheetLine>
        ) : draft.productId === null && !searching ? (
          <Marked
            mark={t(read.offer ? "mark.otherCode" : "mark.officeChooses")}
          >
            <Unmatched
              label={t("product")}
              text={read.productText}
              onFind={() => {
                setSearching(true);
                open("productId");
              }}
            />
            {read.offer ? (
              <IsItThis
                product={read.offer}
                disabled={busy}
                onYes={() => choose(read.offer!.id)}
              />
            ) : null}
          </Marked>
        ) : (
          <Marked
            mark={
              draft.productId !== null || !read.productText
                ? markOf("productId")
                : t("mark.leftForOffice", { text: read.productText })
            }
          >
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
                choose(productId);
              }}
            />
          </Marked>
        )}
      </div>
      <div data-field="customerId">
        {chosen && !shows.customer ? (
          <SheetLine
            label={t("customer")}
            onOpen={mayReadCustomers ? () => open("customerId") : undefined}
          >
            <CustomerSign customer={chosen} className="mr-1.5" />
            {chosen.name}
          </SheetLine>
        ) : !mayReadCustomers ? (
          <Marked
            mark={t("mark.sheetSays", { text: read.customerText || "—" })}
          >
            <Notice tone="warning" title={t("askOffice")} />
          </Marked>
        ) : !draft.customerId && !finding ? (
          <Marked mark={t("mark.unknownCustomer")}>
            <Unmatched
              label={t("customer")}
              text={read.customerText}
              onFind={() => {
                setFinding(true);
                open("customerId");
              }}
            />
          </Marked>
        ) : (
          <Marked
            mark={markOf(
              "customerId",
              read.customerText
                ? t("mark.sheetSays", { text: read.customerText })
                : undefined,
            )}
          >
            <CustomerPicker
              label={t("customer")}
              value={draft.customerId}
              unlinkedLabel={t("choose")}
              searchPlaceholder={t("findCustomer")}
              disabled={busy}
              onChange={(customerId) => set({ customerId })}
            />
            <ErrorNotice message={errorOf("customerId") ?? null} />
          </Marked>
        )}
      </div>
      <div data-field="pieces">
        {shows.pieces ? (
          <div className="space-y-2">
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
                  (moreThanJob
                    ? t("mark.moreThanJob")
                    : usual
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
            <JobBlocks counts={{ left: 0, here: 0, make: pallets }} />
          </div>
        ) : (
          <SheetLine label={t("ordered")} onOpen={() => open("pieces")}>
            {t("piecesLine", {
              pieces: whole
                ? format.number(draft.ordered!)
                : `${format.number(draft.ordered!)} ${unit}`,
              pallets,
            })}
          </SheetLine>
        )}
      </div>
      {madeOn ? (
        <div className="flex items-center gap-1 text-sm text-muted">
          <p>{t("made", { day: dayMonth(madeOn) })}</p>
          <IconButton label={t("removeMade")} onClick={() => setMadeOn("")}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      <StickyActionBar placement={bar}>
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
      </StickyActionBar>
    </form>
  );
}

/** The two numbers of the pieces share one line. */
type Field = "number" | "deliveryOn" | "productId" | "customerId" | "pieces";
const fieldOf = (key: keyof JobDraft): Field =>
  key === "ordered" || key === "perPallet" ? "pieces" : key;

/** What the sheet says and the app does not know, with the way to its list. */
function Unmatched({
  label,
  text,
  onFind,
}: {
  readonly label: string;
  readonly text: string;
  readonly onFind: () => void;
}) {
  const t = useTranslations("PalletsFloor.photo");
  return (
    <div className="flex min-h-11 items-center gap-3">
      <span className="w-24 shrink-0 text-sm text-muted">{label}</span>
      <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{text}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={onFind}
      >
        <Search aria-hidden="true" />
        {t("findProduct")}
      </Button>
    </div>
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
