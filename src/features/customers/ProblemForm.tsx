"use client";

import { Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  PROBLEM_KINDS,
  PROBLEM_LIMITS,
} from "../../../convex/model/customers/problems";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useMutation, useQuery } from "@/lib/convex/react";
import {
  CustomerRecordSheet,
  RecordForm,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import { answered, type Problem } from "./customerRecords";
import {
  EMPTY_PROBLEM,
  filledIn,
  jobsOf,
  keptWords,
  piecesOf,
  sameProblem,
  typed,
  type ProblemCustomer,
  type ProblemDraft,
  type ProblemField,
} from "./problemDraft";
import { CustomerField } from "./ProblemCustomer";
import {
  AddPhoto,
  ChatPhotos,
  Choices,
  NewPhotoTile,
  OnlyTheStart,
  PhotoList,
  PleaseCheck,
  PROBLEM_ICONS,
  SavedChatPhotos,
  SavedPhotos,
  type ChatPhoto,
  type SignPhotos,
} from "./ProblemParts";
import { useCustomerCommand } from "./useCustomerCommand";
import { useOrganizationZone } from "./useOrganizationZone";
import { useProblemPhotos } from "./useProblemPhotos";
import { useProblemReading, type ProblemReading } from "./useProblemReading";

/** What is known already when a new problem is started somewhere. */
export interface ProblemStart {
  readonly customer?: ProblemCustomer;
  /** What the customer wrote; read by AI like pasted words. */
  readonly words?: string;
  readonly photos?: readonly File[];
  /** The day the customer said it; without one, today. */
  readonly receivedOn?: string;
  /** The messages of a chat it comes from. */
  readonly chat?: {
    /** Those that are still there, also while the form is open. */
    readonly messages: readonly {
      readonly messageId: Id<"customerLineMessages">;
      /** Of a message with a photo. AI does not read it. */
      readonly photo?: ChatPhoto["state"];
    }[];
    readonly signPhotos: SignPhotos;
    /** Something else, such as a video, can only be opened in the chat. */
    readonly otherFiles: number;
  };
}

/** The panel for a new problem, from wherever it is opened. */
export function NewProblemSheet({
  control,
  start,
}: RecordSheetProps<{ readonly start?: ProblemStart }>) {
  const t = useTranslations("CustomerProblems");
  return (
    <CustomerRecordSheet
      {...control}
      title={t("save")}
      focusPanel={start?.chat !== undefined}
    >
      <ProblemForm start={start} />
    </CustomerRecordSheet>
  );
}

/** Kind, words and customer are enough; a picture or pasted words fill it. */
export function ProblemForm({
  problem,
  start,
  onCancel,
  finish,
}: {
  /** Absent: a new one. */
  readonly problem?: Problem;
  readonly start?: ProblemStart | undefined;
  readonly onCancel?: () => void;
  readonly finish?: (close: () => void) => void;
}) {
  const t = useTranslations("CustomerProblems.form");
  const kinds = useTranslations("CustomerProblems.kinds");
  const id = useId();
  const today = useBusinessDate(useOrganizationZone());
  const save = useMutation(api.customers.problems.save);
  const command = useCustomerCommand(`problem:${problem?.problemId ?? "new"}`);
  const draft = useRecordDraft<
    Problem | { readonly version: number },
    ProblemDraft
  >(problem ?? { version: 0 }, (row) =>
    "problemId" in row
      ? {
          customer: {
            customerId: row.customer.customerId,
            name: row.customer.name,
          },
          kind: row.kind,
          words: row.words,
          quantity: row.quantity === undefined ? "" : String(row.quantity),
          jobs: row.jobs.join(", "),
          products: row.products.map(({ productId, name }) => ({
            productId,
            name: name ?? t("otherProduct"),
          })),
          receivedOn: row.receivedOn,
          files: row.files,
          leftOut: [],
          marks: {},
          cut: false,
        }
      : {
          ...EMPTY_PROBLEM,
          customer: start?.customer
            ? {
                customerId: start.customer.customerId,
                name: start.customer.name,
              }
            : null,
          receivedOn: start?.receivedOn ?? "",
          ...keptWords(start?.words ?? ""),
        },
  );
  const { form, saved, set, version, reset } = draft;
  const change = (values: Parameters<typeof typed>[1]) =>
    set((now) => typed(now, values));
  const photos = useProblemPhotos();
  const reading = useProblemReading({
    onFound: (found, askedFor) => {
      set((now) => filledIn(now, found, askedFor));
      return filledIn(form, found, askedFor) !== form;
    },
    enough: !!form.words.trim() && form.kind !== null && form.customer !== null,
  });
  const wanted = problem
    ? []
    : (start?.chat?.messages ?? []).filter(
        ({ messageId }) => !form.leftOut.includes(messageId),
      );
  // A file can turn out to be a photo while the form is open: one too many.
  const tooMany = new Set(
    wanted
      .filter(({ photo }) => photo)
      .slice(PROBLEM_LIMITS.files - photos.photos.length),
  );
  const taken = wanted.filter((message) => !tooMany.has(message));
  const chatPhotos =
    problem?.chatPhotos ??
    taken.flatMap(({ messageId, photo }) =>
      photo ? [{ messageId, state: photo }] : [],
    );
  const savedPhotos = chatPhotos.length + form.files.length;
  // The same tap in the chat fills it again, so leaving it loses nothing.
  const asFilledIn =
    !!start?.chat && !Object.values(form.marks).includes("TYPED");
  const [read, setRead] = useState("");
  const [more, setMore] = useState<boolean>();

  function readWords(text: string) {
    // What is read is what is kept.
    const words = keptWords(text).words.trim();
    // A saved problem was filled in by somebody already.
    if (problem || !words) return;
    setRead(words);
    reading.read({ text: words }, form.customer?.customerId);
  }
  function addPhotos(files: readonly File[]) {
    const room = PROBLEM_LIMITS.files - savedPhotos - photos.photos.length;
    for (const { sent, isThere } of photos.add(files, room))
      if (!problem)
        reading.read(
          {
            photo: sent.then((answer) => (answer.ok ? answer.photo : null)),
            isThere,
          },
          form.customer?.customerId,
        );
  }

  const begin = useEffectEvent(() => {
    if (start?.photos?.length) addPhotos(start.photos);
    if (start?.words) readWords(start.words);
  });
  // oxlint-disable-next-line react/set-state-in-effect -- sending and reading what was given starts once, when the form opens
  useEffect(() => begin(), []);

  // A picture or words that are pasted anywhere in the panel, before a field
  // was chosen.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (command.busy || !event.clipboardData) return;
    const text = event.clipboardData.getData("text/plain").trim();
    const pictures = [...event.clipboardData.files].filter(({ type }) =>
      type.startsWith("image/"),
    );
    // Office programs put a picture of the words beside them.
    if (!text && pictures.length) {
      event.preventDefault();
      addPhotos(pictures);
      return;
    }
    const field =
      event.target instanceof Element &&
      event.target.closest("input, textarea");
    if (field || !text) return;
    event.preventDefault();
    const words = [form.words, text].filter(Boolean).join("\n");
    change({ words });
    readWords(words);
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, []);

  const receivedOn = form.receivedOn || today;
  const pieces = piecesOf(form);
  const missing = [
    form.words.trim() ? "" : t("missingWords"),
    form.kind ? "" : t("missingKind"),
    form.customer ? "" : t("missingCustomer"),
  ].filter(Boolean);
  const look = (field: ProblemField) =>
    form.marks[field] === "UNSURE" ? <PleaseCheck /> : undefined;
  const failed = command.failure?.field;
  const error = (field: "words" | "quantity" | "jobs" | "receivedOn") =>
    failed === field ? t(`fieldErrors.${field}`) : undefined;

  return (
    <RecordForm
      dirty={
        (!asFilledIn && !sameProblem(form, saved)) || photos.photos.length > 0
      }
      discard={() => {
        reading.cancel();
        photos.clear();
        reset();
      }}
      command={command}
      {...(problem
        ? {
            latest:
              problem.status === "DONE"
                ? { hasNewer: true, load: (leave: () => void) => leave() }
                : draft,
          }
        : {})}
      {...(missing.length
        ? { missing: t("missing", { what: missing.join(", ") }) }
        : {})}
      savable={
        missing.length === 0 &&
        pieces !== null &&
        (!problem || !sameProblem(form, saved) || photos.photos.length > 0)
      }
      {...(onCancel ? { onCancel } : {})}
      {...(finish ? { finish } : {})}
      onSubmit={(done) => {
        if (!form.customer || !form.kind || pieces === null) return;
        const args = {
          customerId: form.customer.customerId,
          expectedVersion: version,
          ...(problem ? { problemId: problem.problemId } : {}),
          ...(taken.length
            ? { messageIds: taken.map(({ messageId }) => messageId) }
            : {}),
          receivedOn,
          kind: form.kind,
          words: form.words,
          ...(pieces === undefined ? {} : { quantity: pieces }),
          jobs: jobsOf(form),
          productIds: form.products.map(({ productId }) => productId),
        };
        command.run(
          [args, form.files, photos.photos.map(({ key }) => key)],
          async (requestId) => {
            const added: Id<"customerDocuments">[] = [];
            for (const sent of await photos.allSent()) {
              if (!sent.ok)
                return { ok: true, value: { ok: false, code: sent.code } };
              added.push(sent.photo.fileId);
            }
            const answer = await save({
              ...args,
              files: [...form.files, ...added],
              requestId,
            });
            if (answer.ok && "gone" in answer.value) {
              const { gone } = answer.value;
              set((now) => ({ ...now, leftOut: [...now.leftOut, ...gone] }));
            }
            return answer;
          },
          done,
        );
      }}
    >
      <div className="space-y-2">
        <PhotoList>
          {problem ? (
            <SavedChatPhotos problem={problem} />
          ) : start?.chat ? (
            <ChatPhotos
              photos={chatPhotos}
              sign={start.chat.signPhotos}
              onRemove={(messageId) =>
                change({ leftOut: [...form.leftOut, messageId] })
              }
            />
          ) : null}
          <SavedPhotos
            files={form.files}
            before={chatPhotos.length}
            onRemove={(file) =>
              change({ files: form.files.filter((kept) => kept !== file) })
            }
          />
          <NewPhotos photos={photos} before={savedPhotos} onAdd={addPhotos} />
        </PhotoList>
        {start?.chat?.otherFiles ? (
          <p className="text-xs text-muted">
            {t("staysInChat", { count: start.chat.otherFiles })}
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <FormField
          id={`${id}-words`}
          label={t("words")}
          required
          hint={
            form.cut ? (
              <>
                {look("words")}
                <OnlyTheStart />
              </>
            ) : (
              look("words")
            )
          }
          error={error("words")}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              placeholder={t("wordsPlaceholder")}
              value={form.words}
              onChange={(event) => {
                const words = event.target.value;
                change({ words });
                // The change itself says so: a paste can also change nothing.
                const { inputType } = event.nativeEvent as InputEvent;
                if (inputType === "insertFromPaste") readWords(words);
              }}
            />
          )}
        </FormField>
        <ReadingLine
          reading={reading}
          onRead={
            !problem &&
            form.marks.words === "TYPED" &&
            form.words.trim() !== "" &&
            form.words.trim() !== read &&
            (!form.kind || !form.customer)
              ? () => readWords(form.words)
              : undefined
          }
        />
      </div>
      <Choices
        label={t("kind")}
        required
        hint={look("kind")}
        value={form.kind}
        onChoose={(kind) => change({ kind })}
        options={PROBLEM_KINDS.map((kind) => ({
          value: kind,
          label: kinds(kind),
          icon: PROBLEM_ICONS[kind],
        }))}
      />
      <CustomerField
        customer={form.customer}
        hint={look("customer")}
        onChoose={(customer) => change({ customer })}
      />
      <div className="grid grid-cols-2 gap-3">
        <FormField
          id={`${id}-quantity`}
          label={t("quantity")}
          hint={look("quantity")}
          error={
            pieces === null ? t("fieldErrors.quantity") : error("quantity")
          }
        >
          {(props) => (
            <Input
              {...props}
              inputMode="numeric"
              autoComplete="off"
              value={form.quantity}
              onChange={(event) => change({ quantity: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-jobs`}
          label={t("jobs")}
          hint={look("jobs")}
          error={error("jobs")}
        >
          {(props) => (
            <Input
              {...props}
              autoComplete="off"
              value={form.jobs}
              onChange={(event) => change({ jobs: event.target.value })}
            />
          )}
        </FormField>
      </div>
      <Disclosure
        label={t("more")}
        plain
        open={
          (more ?? form.products.length > 0) ||
          failed === "productIds" ||
          failed === "receivedOn"
        }
        onToggle={setMore}
        contentClassName="space-y-4"
      >
        <FormField
          id={`${id}-received`}
          label={t("receivedOn")}
          error={error("receivedOn")}
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              max={today}
              value={receivedOn}
              onChange={(event) => change({ receivedOn: event.target.value })}
            />
          )}
        </FormField>
        {form.customer ? (
          <ProductsField
            key={form.customer.customerId}
            customerId={form.customer.customerId}
            products={form.products}
            unsure={form.marks.products === "UNSURE"}
            failed={failed === "productIds"}
            onChange={(products) => change({ products })}
          />
        ) : null}
      </Disclosure>
    </RecordForm>
  );
}

function NewPhotos({
  photos,
  before,
  onAdd,
}: {
  readonly photos: ReturnType<typeof useProblemPhotos>;
  /** How many are saved already. */
  readonly before: number;
  readonly onAdd: (files: readonly File[]) => void;
}) {
  const t = useTranslations("CustomerProblems.photos");
  const all = before + photos.photos.length;
  return (
    <>
      {photos.photos.map((photo, index) => (
        <NewPhotoTile
          key={photo.key}
          photo={photo}
          name={t("photo", { number: before + index + 1 })}
          onRemove={() => photos.remove(photo.key)}
          onAgain={() => void photos.again(photo.key)}
        />
      ))}
      {all < PROBLEM_LIMITS.files ? (
        <AddPhoto first={all === 0} onAdd={onAdd} />
      ) : null}
    </>
  );
}

/** What AI is doing, or the button that asks it about typed words. */
function ReadingLine({
  reading,
  onRead,
}: {
  readonly reading: ProblemReading;
  readonly onRead: (() => void) | undefined;
}) {
  const t = useTranslations("CustomerProblems.reading");
  const { result } = reading;
  return (
    <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      <span role="status" className="inline-flex items-center gap-1.5">
        {reading.reading ? (
          <>
            <Spinner role="presentation" className="size-3.5 text-link" />
            {t("reading")}
          </>
        ) : result === undefined || onRead ? null : typeof result ===
          "object" ? (
          result.message
        ) : (
          t(result === "FILLED" ? "filled" : "nothing")
        )}
      </span>
      {onRead && !reading.reading ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-3 min-h-9 dense:-ml-2"
          onClick={onRead}
        >
          <Sparkles aria-hidden="true" />
          {t("fill")}
        </Button>
      ) : null}
    </div>
  );
}

function ProductsField({
  customerId,
  products,
  unsure,
  failed,
  onChange,
}: {
  readonly customerId: Id<"customers">;
  readonly products: ProblemDraft["products"];
  readonly unsure: boolean;
  readonly failed: boolean;
  readonly onChange: (products: ProblemDraft["products"]) => void;
}) {
  const t = useTranslations("CustomerProblems.form");
  const choices = answered(
    useQuery(api.customers.records.listCustomerProductChoices, { customerId }),
  );
  const unpicked = (choices?.products ?? []).filter(
    ({ productId }) =>
      !products.some((picked) => picked.productId === productId),
  );
  if (!products.length && !choices?.products.length) return null;
  return (
    <div className="space-y-2">
      <FormSelect
        label={t("products")}
        {...(failed ? { error: t("fieldErrors.productIds") } : {})}
        placeholder={t("addProduct")}
        emptyLabel={t("addProduct")}
        value=""
        disabled={
          !unpicked.length || products.length >= PROBLEM_LIMITS.products
        }
        onValueChange={(productId) => {
          const product = unpicked.find(
            (choice) => choice.productId === productId,
          );
          if (product)
            onChange([
              ...products,
              { productId: product.productId, name: product.name },
            ]);
        }}
        options={unpicked.map(({ productId, sku, name }) => ({
          value: productId,
          label: `${sku} · ${name}`,
        }))}
      />
      {products.length ? (
        <ul aria-label={t("products")} className="flex flex-wrap gap-1.5">
          {products.map(({ productId, name }) => (
            <li
              key={productId}
              className="inline-flex max-w-full items-center rounded-md border border-border bg-raised pl-2 text-sm"
            >
              <span className="min-w-0 wrap-anywhere">{name}</span>
              <IconButton
                variant="ghost"
                label={t("removeProduct", { product: name })}
                onClick={() =>
                  onChange(
                    products.filter((picked) => picked.productId !== productId),
                  )
                }
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : null}
      {unsure ? (
        <p className="text-xs">
          <PleaseCheck />
        </p>
      ) : null}
    </div>
  );
}
