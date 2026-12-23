"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import { siteName } from "../../../convex/model/customers/places";
import {
  DOCUMENT_KINDS,
  DOCUMENT_TYPES,
  isDocumentFile,
  RECORD_LIMITS,
  type DocumentKind,
} from "../../../convex/model/customers/records";
import {
  CustomerRecordSheet,
  RecordForm,
  useRecordDraft,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import { answered, type CustomerDocument } from "./customerRecords";
import { LinkSelect } from "./LinkSelect";
import { useCustomerCommand } from "./useCustomerCommand";

/** A manual can be 15 MB, and a loading bay's Wi-Fi is slow. */
const UPLOAD_TIMEOUT_MS = 180_000;
const isImage = (contentType: string) => contentType.startsWith("image/");

type Form = {
  readonly kind: DocumentKind;
  readonly title: string;
  readonly revision: string;
  readonly siteId: string;
  readonly productId: string;
};
type Row = Partial<CustomerDocument> & { readonly version: number };

const toForm = (row: Row): Form => ({
  kind: row.kind ?? "PACKAGING_STANDARD",
  title: row.title ?? "",
  revision: row.revision ?? "",
  siteId: row.siteId ?? "",
  productId: row.productId ?? "",
});

export interface DocumentFormProps {
  readonly customerId: Id<"customers">;
  /** Absent: a new document. */
  readonly document: CustomerDocument | undefined;
  /** Upload a new version of `document` instead of editing its details. */
  readonly replace: boolean;
}

export function DocumentSheet({
  control,
  ...form
}: RecordSheetProps<DocumentFormProps>) {
  const t = useTranslations("CustomerProfile.documents");
  return (
    <CustomerRecordSheet
      {...control}
      title={t(form.replace ? "replace" : form.document ? "edit" : "add")}
      {...(form.replace && form.document
        ? { description: t("replaceHint", { document: form.document.title }) }
        : {})}
    >
      <DocumentForm {...form} />
    </CustomerRecordSheet>
  );
}

function DocumentForm({ customerId, document, replace }: DocumentFormProps) {
  const t = useTranslations("CustomerProfile.documents");
  const id = useId();
  const uploads = !document || replace;
  const start = useMutation(api.customers.documents.startCustomerDocument);
  const finish = useMutation(api.customers.documents.finishCustomerDocument);
  const update = useMutation(api.customers.documents.updateCustomerDocument);
  const command = useCustomerCommand(
    `document:${customerId}:${document?.documentId ?? "new"}`,
  );
  const places = answered(
    useQuery(api.customers.places.getCustomerPlaces, { customerId }),
  );
  const choices = answered(
    useQuery(api.customers.records.listCustomerProductChoices, { customerId }),
  );
  const draft = useRecordDraft<Row, Form>(
    document ?? { version: 0 },
    // A new version has its own revision; the rest carries over.
    (row) => ({ ...toForm(row), ...(replace ? { revision: "" } : {}) }),
  );
  const { form, set, dirty, version, reset } = draft;
  const [file, setFile] = useState<File>();
  const [fileInput, setFileInput] = useState(0);
  // A file that arrived is only finished on a retry, never sent twice.
  const uploaded = useRef<{
    readonly content: string;
    readonly documentId: Id<"customerDocuments">;
  }>(undefined);
  // Leaving the form, or dropping what is in it, stops the file on its way.
  const upload = useRef<AbortController>(undefined);
  useEffect(() => () => upload.current?.abort(), []);
  const badFile = file !== undefined && !isDocumentFile(file.type, file.size);
  const photo = form.kind === "REFERENCE_PHOTO";
  const contentType = uploads ? file?.type : document.mimeType;
  const badKind =
    photo && !badFile && contentType !== undefined && !isImage(contentType);
  const details = {
    kind: form.kind,
    title: form.title,
    ...(form.revision.trim() ? { revision: form.revision } : {}),
    ...(form.siteId ? { siteId: form.siteId as Id<"customerSites"> } : {}),
    ...(form.productId
      ? { productId: form.productId as Id<"finishedGoodsProducts"> }
      : {}),
  };
  const error = (
    field: "title" | "kind" | "revision" | "siteId" | "productId",
  ) =>
    command.failure?.field === field ? t(`fieldErrors.${field}`) : undefined;

  /** Asks for a link, sends the file, then puts it on the customer. */
  async function add(chosen: File, content: string, requestId: string) {
    const refused = (code: string, field?: string) => ({
      ok: true as const,
      value: { ok: false as const, code, field },
    });
    upload.current?.abort();
    const { signal } = (upload.current = new AbortController());
    if (uploaded.current?.content !== content) {
      uploaded.current = undefined;
      const started = await start({
        customerId,
        ...details,
        ...(document ? { replacesId: document.documentId } : {}),
        contentType: chosen.type,
        size: chosen.size,
      });
      if (!started.ok) return started;
      const target = started.value;
      if (target.status === "limited") return refused("UPLOAD_LIMITED");
      if (target.status === "refused")
        return refused(target.code, target.field);
      try {
        await uploadSignedFile(target, chosen, signal, UPLOAD_TIMEOUT_MS);
      } catch {
        return refused("UPLOAD_FAILED");
      }
      if (signal.aborted) return refused("UPLOAD_FAILED");
      uploaded.current = { content, documentId: target.documentId };
    }
    const outcome = await finish({
      customerId,
      requestId,
      documentId: uploaded.current.documentId,
    });
    if (outcome.ok) uploaded.current = undefined;
    return outcome;
  }

  return (
    <RecordForm
      dirty={dirty || file !== undefined}
      discard={() => {
        upload.current?.abort();
        uploaded.current = undefined;
        reset();
        setFile(undefined);
        setFileInput((count) => count + 1);
      }}
      command={command}
      {...(document && !replace ? { latest: draft } : {})}
      savable={
        form.title.trim() !== "" &&
        !badKind &&
        (uploads ? file !== undefined && !badFile : dirty)
      }
      {...(uploads ? { submitLabel: t("upload") } : {})}
      onSubmit={(done) => {
        if (uploads) {
          if (!file) return;
          const content = JSON.stringify([
            details,
            document?.documentId,
            file.name,
            file.size,
            file.lastModified,
          ]);
          command.run(
            content,
            (requestId) => add(file, content, requestId),
            done,
          );
          return;
        }
        const args = {
          customerId,
          documentId: document.documentId,
          expectedVersion: version,
          ...details,
        };
        command.run(args, (requestId) => update({ ...args, requestId }), done);
      }}
    >
      {uploads ? (
        <FormField
          id={`${id}-file`}
          label={t("file")}
          required
          hint={t("fileHint")}
          error={
            badFile || command.failure?.field === "file"
              ? t("fieldErrors.file")
              : undefined
          }
        >
          {(field) => (
            <Input
              {...field}
              key={fileInput}
              type="file"
              accept={(photo
                ? DOCUMENT_TYPES.filter(isImage)
                : DOCUMENT_TYPES
              ).join(",")}
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                setFile(chosen);
                if (chosen && !form.title.trim())
                  set({
                    title: chosen.name
                      .replace(/\.[^.]+$/, "")
                      .slice(0, RECORD_LIMITS.title),
                  });
              }}
            />
          )}
        </FormField>
      ) : null}
      <FormSelect
        label={t("kind")}
        placeholder={t("kind")}
        emptyLabel=""
        value={form.kind}
        onValueChange={(kind) => set({ kind: kind as DocumentKind })}
        error={badKind ? t("fieldErrors.kind") : error("kind")}
        options={DOCUMENT_KINDS.map((kind) => ({
          value: kind,
          label: t(`kinds.${kind}`),
        }))}
      />
      <FormField
        id={`${id}-title`}
        label={t("title")}
        required
        error={error("title")}
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            maxLength={RECORD_LIMITS.title}
            value={form.title}
            onChange={(event) => set({ title: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id={`${id}-revision`}
        label={t("revision")}
        hint={t("revisionHint")}
        error={error("revision")}
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            maxLength={RECORD_LIMITS.revision}
            value={form.revision}
            onChange={(event) => set({ revision: event.target.value })}
          />
        )}
      </FormField>
      <LinkSelect
        label={t("site")}
        none={t("allSites")}
        value={form.siteId}
        onChange={(siteId) => set({ siteId })}
        error={error("siteId")}
        current={document?.siteId && document.siteName}
        options={(places?.sites ?? []).flatMap((site) =>
          site.siteId ? [{ value: site.siteId, label: siteName(site) }] : [],
        )}
      />
      <LinkSelect
        label={t("product")}
        none={t("allProducts")}
        hint={
          photo
            ? t("productPhotoHint")
            : choices && !choices.complete
              ? t("productsPartial", { count: choices.products.length })
              : undefined
        }
        value={form.productId}
        onChange={(productId) => set({ productId })}
        error={error("productId")}
        current={document?.productId && (document.productName ?? t("product"))}
        options={(choices?.products ?? []).map(({ productId, sku, name }) => ({
          value: productId,
          label: `${sku} · ${name}`,
        }))}
      />
    </RecordForm>
  );
}
