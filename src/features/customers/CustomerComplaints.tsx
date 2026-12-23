"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionCard } from "@/components/ui/SectionCard";
import { Segmented } from "@/components/ui/Segmented";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/textarea";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import {
  COMPLAINT_STATUSES,
  RECORD_LIMITS,
  type ComplaintStatus,
} from "../../../convex/model/customers/records";
import {
  CustomerRecordSheet,
  RecordForm,
  useHeldRecordEditor,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import { answered, type Complaint } from "./customerRecords";
import { useCustomerCommand } from "./useCustomerCommand";

const TONES: Readonly<Record<ComplaintStatus, BadgeTone>> = {
  OPEN: "danger",
  CONTAINED: "warning",
  CLOSED: "muted",
};

function ComplaintRow({
  complaint,
  onOpen,
}: {
  readonly complaint: Complaint;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("CustomerProfile.complaints");
  const date = useBusinessDateText();
  return (
    <ListRow
      title={complaint.words}
      facts={[
        date(complaint.receivedOn),
        complaint.jobs.join(", "),
        complaint.owner,
      ]
        .filter(Boolean)
        .join(" · ")}
      status={
        <StatusBadge
          tone={TONES[complaint.status]}
          label={t(`status.${complaint.status}`)}
        />
      }
      onOpen={onOpen}
    />
  );
}

/**
 * Rows for complaints nobody has closed yet, for Needs attention, and the
 * panel they open in, which must stay on the page beside them.
 */
export function useOpenComplaints({
  customerId,
  complaints,
  canEdit,
  today,
}: Omit<ComplaintsProps, "complaints"> & {
  /** Undefined until they are known. */
  readonly complaints: readonly Complaint[] | undefined;
}) {
  const editor = useComplaintEditor(complaints);
  const open = (complaints ?? []).filter(({ status }) => status !== "CLOSED");
  return {
    rows: open.length
      ? open.map((complaint) => (
          <ComplaintRow
            key={complaint.complaintId}
            complaint={complaint}
            onOpen={() => editor.edit(complaint.complaintId)}
          />
        ))
      : null,
    sheet: (
      <ComplaintEditor
        editor={editor}
        customerId={customerId}
        canEdit={canEdit}
        today={today}
      />
    ),
  };
}

interface ComplaintsProps {
  readonly customerId: Id<"customers">;
  readonly complaints: readonly Complaint[];
  readonly canEdit: boolean;
  readonly today: string | undefined;
}

const useComplaintEditor = (complaints: readonly Complaint[] | undefined) =>
  useHeldRecordEditor((key: string) =>
    complaints?.find(({ complaintId }) => complaintId === key),
  );

/** Every complaint on file, for the Details tab. */
export function ComplaintsCard({ complaints, ...props }: ComplaintsProps) {
  const t = useTranslations("CustomerProfile.complaints");
  const { canEdit } = props;
  const editor = useComplaintEditor(complaints);
  return (
    <SectionCard
      title={t("title")}
      meta={complaints.length > 1 ? String(complaints.length) : undefined}
      actions={
        canEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => editor.edit(null)}
          >
            <Plus aria-hidden="true" />
            {t("add")}
          </Button>
        ) : null
      }
    >
      {complaints.length ? (
        <RowList plain data-testid="customer-complaints">
          {complaints.map((complaint) => (
            <ComplaintRow
              key={complaint.complaintId}
              complaint={complaint}
              onOpen={() => editor.edit(complaint.complaintId)}
            />
          ))}
        </RowList>
      ) : (
        <p className="text-sm text-muted">{t("empty")}</p>
      )}
      <ComplaintEditor editor={editor} {...props} />
    </SectionCard>
  );
}

function ComplaintEditor({
  editor: { control, row },
  ...props
}: Omit<ComplaintsProps, "complaints"> & {
  readonly editor: ReturnType<typeof useComplaintEditor>;
}) {
  return <ComplaintSheet control={control} complaint={row} {...props} />;
}

export function ComplaintSheet({
  control,
  customerId,
  complaint,
  canEdit,
  today,
}: RecordSheetProps<{
  readonly customerId: Id<"customers">;
  /** Absent: a new complaint. */
  readonly complaint: Complaint | undefined;
  readonly canEdit: boolean;
  /** The day a new complaint starts from. */
  readonly today: string | undefined;
}>) {
  const t = useTranslations("CustomerProfile.complaints");
  return (
    <CustomerRecordSheet
      {...control}
      title={t(complaint ? "complaint" : "add")}
      {...(complaint ? {} : { description: t("hint") })}
    >
      {canEdit ? (
        <ComplaintForm
          customerId={customerId}
          complaint={complaint}
          today={today ?? ""}
        />
      ) : complaint ? (
        <ComplaintDetails complaint={complaint} />
      ) : null}
    </CustomerRecordSheet>
  );
}

function ComplaintDetails({ complaint }: { readonly complaint: Complaint }) {
  const t = useTranslations("CustomerProfile.complaints");
  const date = useBusinessDateText();
  const facts: readonly [string, ReactNode][] = [
    ["receivedOn", date(complaint.receivedOn)],
    ["words", complaint.words],
    ["quantity", complaint.quantity],
    ["jobs", complaint.jobs.join(", ")],
    [
      "products",
      complaint.products
        .map(({ name }) => name ?? t("otherProduct"))
        .join(", "),
    ],
    ["owner", complaint.owner],
    ["containment", complaint.containment],
    ["rootCause", complaint.rootCause],
    ["correctiveAction", complaint.correctiveAction],
    ["closedOn", complaint.closedOn && date(complaint.closedOn)],
  ];
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <StatusBadge
        tone={TONES[complaint.status]}
        label={t(`status.${complaint.status}`)}
      />
      <DescriptionList
        items={facts.flatMap(([id, value]) =>
          value === undefined || value === ""
            ? []
            : [
                {
                  id,
                  label: t(`fields.${id as "words"}`),
                  value: <span className="whitespace-pre-line">{value}</span>,
                },
              ],
        )}
      />
    </div>
  );
}

const TEXTS = ["containment", "rootCause", "correctiveAction"] as const;
type Form = Readonly<Record<(typeof TEXTS)[number], string>> & {
  readonly receivedOn: string;
  readonly words: string;
  readonly quantity: string;
  /** As typed: one job number per line, or split by commas. */
  readonly jobs: string;
  readonly products: readonly {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly name: string;
  }[];
  readonly owner: string;
  readonly status: ComplaintStatus;
  readonly closedOn: string;
};
type Row = Partial<Complaint> & { readonly version: number };

function ComplaintForm({
  customerId,
  complaint,
  today,
}: {
  readonly customerId: Id<"customers">;
  readonly complaint: Complaint | undefined;
  readonly today: string;
}) {
  const t = useTranslations("CustomerProfile.complaints");
  const id = useId();
  const save = useMutation(api.customers.records.saveCustomerComplaint);
  const command = useCustomerCommand(
    `complaint:${customerId}:${complaint?.complaintId ?? "new"}`,
  );
  const choices = answered(
    useQuery(api.customers.records.listCustomerProductChoices, { customerId }),
  );
  const draft = useRecordDraft<Row, Form>(
    complaint ?? { version: 0, receivedOn: today },
    (row) => ({
      receivedOn: row.receivedOn ?? "",
      words: row.words ?? "",
      quantity: row.quantity === undefined ? "" : String(row.quantity),
      jobs: (row.jobs ?? []).join("\n"),
      products: (row.products ?? []).map(({ productId, name }) => ({
        productId,
        name: name ?? t("otherProduct"),
      })),
      owner: row.owner ?? "",
      status: row.status ?? "OPEN",
      containment: row.containment ?? "",
      rootCause: row.rootCause ?? "",
      correctiveAction: row.correctiveAction ?? "",
      closedOn: row.closedOn ?? "",
    }),
  );
  const { form, set, dirty, version, reset, load } = draft;
  // The organisation's date can arrive after the form has opened.
  if (!complaint && today && !dirty && form.receivedOn === "") load();
  const error = (field: string) =>
    command.failure?.field === field
      ? t(`fieldErrors.${field as "words"}`)
      : undefined;
  /** What each status needs before it can be saved. */
  const needed: readonly (typeof TEXTS)[number][] =
    form.status === "CLOSED"
      ? TEXTS
      : form.status === "CONTAINED"
        ? ["containment"]
        : [];
  const quantity = form.quantity.trim();
  const amount = Number(quantity);
  const badQuantity =
    quantity !== "" &&
    !(
      Number.isFinite(amount) &&
      amount >= 0 &&
      amount <= RECORD_LIMITS.quantity
    );
  const unpicked = (choices?.products ?? []).filter(
    ({ productId }) =>
      !form.products.some((picked) => picked.productId === productId),
  );
  const text = (field: "words" | (typeof TEXTS)[number], required: boolean) => (
    <FormField
      id={`${id}-${field}`}
      label={t(`fields.${field}`)}
      required={required}
      hint={field === "words" ? t("wordsHint") : undefined}
      error={error(field)}
    >
      {(props) => (
        <Textarea
          {...props}
          rows={3}
          maxLength={RECORD_LIMITS.complaintText}
          value={form[field]}
          onChange={(event) => set({ [field]: event.target.value })}
        />
      )}
    </FormField>
  );
  return (
    <RecordForm
      dirty={dirty}
      discard={reset}
      command={command}
      latest={draft}
      savable={
        dirty &&
        form.receivedOn !== "" &&
        form.words.trim() !== "" &&
        !badQuantity &&
        needed.every((field) => form[field].trim()) &&
        (form.status !== "CLOSED" || form.closedOn !== "")
      }
      onSubmit={(done) => {
        const args = {
          customerId,
          expectedVersion: version,
          ...(complaint ? { complaintId: complaint.complaintId } : {}),
          receivedOn: form.receivedOn,
          words: form.words,
          ...(quantity ? { quantity: amount } : {}),
          ...(form.owner.trim() ? { owner: form.owner } : {}),
          ...(Object.fromEntries(
            TEXTS.flatMap((field) =>
              form[field].trim() ? [[field, form[field]]] : [],
            ),
          ) as Partial<Record<(typeof TEXTS)[number], string>>),
          status: form.status,
          ...(form.status === "CLOSED" ? { closedOn: form.closedOn } : {}),
          jobs: form.jobs
            .split(/[\n,]/)
            .map((job) => job.trim())
            .filter(Boolean),
          productIds: form.products.map(({ productId }) => productId),
        };
        command.run(args, (requestId) => save({ ...args, requestId }), done);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-received`}
          label={t("fields.receivedOn")}
          required
          error={error("receivedOn")}
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              value={form.receivedOn}
              onChange={(event) => set({ receivedOn: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-quantity`}
          label={t("fields.quantity")}
          error={badQuantity ? t("fieldErrors.quantity") : error("quantity")}
        >
          {(props) => (
            <Input
              {...props}
              inputMode="decimal"
              autoComplete="off"
              value={form.quantity}
              onChange={(event) => set({ quantity: event.target.value })}
            />
          )}
        </FormField>
      </div>
      {text("words", true)}
      <FormField
        id={`${id}-jobs`}
        label={t("fields.jobs")}
        hint={t("jobsHint")}
        error={error("jobs")}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            className="font-mono"
            value={form.jobs}
            onChange={(event) => set({ jobs: event.target.value })}
          />
        )}
      </FormField>
      {form.products.length || choices?.products.length ? (
        <div className="space-y-2">
          <FormSelect
            label={t("fields.products")}
            error={error("productIds")}
            placeholder={t("addProduct")}
            emptyLabel={t("addProduct")}
            value=""
            disabled={
              !unpicked.length ||
              form.products.length >= RECORD_LIMITS.complaintProducts
            }
            onValueChange={(productId) => {
              const product = unpicked.find(
                (choice) => choice.productId === productId,
              );
              if (product)
                set({
                  products: [
                    ...form.products,
                    { productId: product.productId, name: product.name },
                  ],
                });
            }}
            options={unpicked.map(({ productId, sku, name }) => ({
              value: productId,
              label: `${sku} · ${name}`,
            }))}
          />
          {form.products.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {form.products.map(({ productId, name }) => (
                <li
                  key={productId}
                  className="inline-flex max-w-full items-center rounded-md border border-border bg-raised pl-2 text-sm"
                >
                  <span className="min-w-0 wrap-anywhere">{name}</span>
                  <IconButton
                    variant="ghost"
                    label={t("removeProduct", { product: name })}
                    onClick={() =>
                      set({
                        products: form.products.filter(
                          (picked) => picked.productId !== productId,
                        ),
                      })
                    }
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <FormField
        id={`${id}-owner`}
        label={t("fields.owner")}
        error={error("owner")}
      >
        {(props) => (
          <Input
            {...props}
            autoComplete="off"
            maxLength={RECORD_LIMITS.owner}
            value={form.owner}
            onChange={(event) => set({ owner: event.target.value })}
          />
        )}
      </FormField>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">{t("fields.status")}</p>
        <Segmented
          fill
          label={t("fields.status")}
          value={form.status}
          onValueChange={(status) =>
            set({
              status,
              ...(status === "CLOSED" && !form.closedOn
                ? { closedOn: today }
                : {}),
            })
          }
          options={COMPLAINT_STATUSES.map((status) => ({
            value: status,
            label: t(`status.${status}`),
          }))}
        />
        <p className="text-xs text-muted">{t(`statusHint.${form.status}`)}</p>
      </div>
      {TEXTS.map((field) => (
        <div key={field}>{text(field, needed.includes(field))}</div>
      ))}
      {form.status === "CLOSED" ? (
        <FormField
          id={`${id}-closed`}
          label={t("fields.closedOn")}
          required
          error={error("closedOn")}
        >
          {(props) => (
            <Input
              {...props}
              type="date"
              min={form.receivedOn}
              value={form.closedOn}
              onChange={(event) => set({ closedOn: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
    </RecordForm>
  );
}
