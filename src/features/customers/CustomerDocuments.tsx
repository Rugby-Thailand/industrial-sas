"use client";

import { useAuth } from "@clerk/nextjs";
import { useMutation, useQuery } from "@/lib/convex/react";
import {
  FileText,
  Images,
  LayoutGrid,
  List,
  MoreVertical,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { optionClasses } from "@/components/ui/optionClasses";
import { SectionCard } from "@/components/ui/SectionCard";
import { Segmented } from "@/components/ui/Segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useSignedLinks } from "@/hooks/useSignedLinks";
import { cn } from "@/lib/utils";
import {
  DOCUMENT_KINDS,
  type DocumentKind,
} from "../../../convex/model/customers/records";
import {
  ConfirmRecordRemoval,
  useHeldRecordEditor,
  type RecordSheetProps,
} from "./CustomerRecordSheet";
import { answered, type CustomerDocument } from "./customerRecords";
import { DocumentSheet } from "./DocumentSheet";

const PAGE = 24;
type View = "grid" | "list";

/** Everything on file for the customer, newest first. */
export function CustomerDocuments({
  customerId,
  canEdit,
  onReadRequirements,
  ticketPhotos,
}: {
  readonly customerId: Id<"customers">;
  readonly canEdit: boolean;
  /** Opens Edit with AI on this document. */
  readonly onReadRequirements: (documentId: string) => void;
  /** The way to the photos on job tickets, which stay with their jobs. */
  readonly ticketPhotos: ReactNode;
}) {
  const t = useTranslations("CustomerProfile.documents");
  const { userId } = useAuth();
  const orgId = useWorkspace().organization?.id;
  const outcome = useQuery(api.customers.documents.listCustomerDocuments, {
    customerId,
  });
  const documents = answered(outcome);
  const sign = useMutation(api.customers.documents.signCustomerDocuments);
  const [kind, setKind] = useState<DocumentKind | "ALL">("ALL");
  const [view, setView] = useState<View>("grid");
  const [shown, setShown] = useState(PAGE);
  const [earlier, setEarlier] = useState(false);
  const byId = (documentId: string) =>
    documents?.find((document) => document.documentId === documentId);
  const editor = useHeldRecordEditor(
    ({ documentId }: { documentId: string; replace: boolean }) =>
      byId(documentId),
  );
  const removal = useHeldRecordEditor(byId);

  const counts = new Map<DocumentKind, number>();
  for (const document of documents ?? [])
    if (!document.superseded)
      counts.set(document.kind, (counts.get(document.kind) ?? 0) + 1);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const kinds = DOCUMENT_KINDS.filter((entry) => counts.has(entry));
  // Its last document can be removed or moved while a kind is chosen.
  const activeKind = kind === "ALL" || counts.has(kind) ? kind : "ALL";
  const matching = (documents ?? []).filter(
    (document) => activeKind === "ALL" || document.kind === activeKind,
  );
  const current = matching.filter((document) => !document.superseded);
  const replaced = matching.filter((document) => document.superseded);
  const page = current.slice(0, shown);
  const { links, invalidate } = useSignedLinks(
    [...page, ...(earlier ? replaced : [])].map(({ documentId }) => documentId),
    // At most 50 links in one call: sign chunks in parallel.
    async (ids) => {
      const chunks: Id<"customerDocuments">[][] = [];
      for (let start = 0; start < ids.length; start += 50)
        chunks.push(ids.slice(start, start + 50) as Id<"customerDocuments">[]);
      const results = await Promise.all(
        chunks.map((documentIds) => sign({ customerId, documentIds })),
      );
      const value: { documentId: string; url: string }[] = [];
      for (const signed of results) {
        if (!signed.ok) return signed;
        value.push(...signed.value);
      }
      return { ok: true, value };
    },
    orgId && userId ? `cust-docs:${orgId}:${userId}:${customerId}` : undefined,
  );

  if (outcome === undefined)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );

  const actionsOf = (document: CustomerDocument): MenuAction[] =>
    canEdit
      ? [
          ...(document.superseded
            ? []
            : [
                {
                  id: "replace",
                  label: t("replace"),
                  icon: Upload,
                  onSelect: () =>
                    editor.edit({
                      documentId: document.documentId,
                      replace: true,
                    }),
                },
                ...(document.kind === "REFERENCE_PHOTO"
                  ? []
                  : [
                      {
                        id: "read",
                        label: t("readRequirements"),
                        icon: Sparkles,
                        onSelect: () => onReadRequirements(document.documentId),
                      },
                    ]),
              ]),
          {
            id: "edit",
            label: t("edit"),
            icon: Pencil,
            onSelect: () =>
              editor.edit({ documentId: document.documentId, replace: false }),
          },
          {
            id: "remove",
            label: t("remove"),
            icon: Trash2,
            tone: "destructive",
            onSelect: () => removal.edit(document.documentId),
          },
        ]
      : [];
  const list = (items: readonly CustomerDocument[]) => (
    <DocumentList
      documents={items}
      view={view}
      links={links}
      onBrokenLink={invalidate}
      actionsOf={actionsOf}
    />
  );

  return (
    <SectionCard
      title={t("documentsTitle")}
      actions={
        <>
          {ticketPhotos}
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => editor.edit(null)}
            >
              <Plus aria-hidden="true" />
              {t("add")}
            </Button>
          ) : null}
        </>
      }
    >
      {total || replaced.length ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={t("kind")}
            className="flex min-w-0 flex-wrap gap-1.5"
          >
            {(["ALL", ...kinds] as const).map((entry) => (
              <button
                key={entry}
                type="button"
                aria-pressed={entry === activeKind}
                onClick={() => {
                  setKind(entry);
                  setShown(PAGE);
                }}
                className={cn(
                  "inline-flex min-h-touch items-center gap-1.5 rounded-md border px-3 text-sm focus-ring dense:min-h-control",
                  optionClasses(entry === activeKind),
                )}
              >
                {entry === "ALL" ? t("all") : t(`kinds.${entry}`)}
                <span className="text-xs text-muted tabular-nums">
                  {entry === "ALL" ? total : counts.get(entry)}
                </span>
              </button>
            ))}
          </div>
          <Segmented
            label={t("view")}
            value={view}
            onValueChange={setView}
            options={[
              {
                value: "grid",
                label: (
                  <>
                    <LayoutGrid aria-hidden="true" />
                    <span className="sr-only">{t("grid")}</span>
                  </>
                ),
              },
              {
                value: "list",
                label: (
                  <>
                    <List aria-hidden="true" />
                    <span className="sr-only">{t("list")}</span>
                  </>
                ),
              },
            ]}
          />
        </div>
      ) : null}
      {current.length ? (
        <>
          {list(page)}
          {current.length > page.length ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShown((count) => count + PAGE)}
            >
              {t("showMore", { count: current.length - page.length })}
            </Button>
          ) : null}
        </>
      ) : (
        <EmptyState
          compact
          icon={<FileText />}
          title={t("empty")}
          body={t("emptyHint")}
          testId="customer-documents-empty"
        />
      )}
      {replaced.length ? (
        <Disclosure
          plain
          label={t("earlier", { count: replaced.length })}
          open={earlier}
          onToggle={setEarlier}
        >
          {list(replaced)}
        </Disclosure>
      ) : null}
      {canEdit ? (
        <>
          <DocumentSheet
            control={editor.control}
            customerId={customerId}
            document={editor.row}
            replace={editor.key?.replace ?? false}
          />
          <DocumentRemoval
            customerId={customerId}
            document={removal.row}
            control={removal.control}
          />
        </>
      ) : null}
    </SectionCard>
  );
}

function DocumentRemoval({
  customerId,
  document,
  control,
}: RecordSheetProps<{
  readonly customerId: Id<"customers">;
  readonly document: CustomerDocument | undefined;
}>) {
  const t = useTranslations("CustomerProfile.documents");
  const remove = useMutation(api.customers.documents.removeCustomerDocument);
  if (!document) return null;
  return (
    <ConfirmRecordRemoval
      scope={`document:${document.documentId}`}
      control={control}
      label={t("remove")}
      title={t("removeTitle", { document: document.title })}
      {...(document.replacesId && !document.superseded
        ? { body: t("removeRestores") }
        : {})}
      content={["remove-document", document.documentId, document.version]}
      remove={(requestId) =>
        remove({
          requestId,
          customerId,
          documentId: document.documentId,
          expectedVersion: document.version,
        })
      }
    />
  );
}

function DocumentList({
  documents,
  view,
  links,
  onBrokenLink,
  actionsOf,
}: {
  readonly documents: readonly CustomerDocument[];
  readonly view: View;
  readonly links: ReadonlyMap<string, string>;
  readonly onBrokenLink: (documentId: string) => void;
  readonly actionsOf: (document: CustomerDocument) => readonly MenuAction[];
}) {
  const t = useTranslations("CustomerProfile.documents");
  const format = useFormatter();
  const grid = view === "grid";
  return (
    <ul
      data-testid="customer-documents"
      className={
        grid
          ? "grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3"
          : "divide-y divide-border"
      }
    >
      {documents.map((document) => {
        const url = links.get(document.documentId);
        const actions = actionsOf(document);
        return (
          <li
            key={document.documentId}
            className={cn(
              "relative flex min-w-0",
              grid
                ? "flex-col overflow-hidden rounded-lg border border-border"
                : "items-center gap-3 py-2",
            )}
          >
            <Thumbnail
              document={document}
              url={url}
              large={grid}
              onBroken={() => onBrokenLink(document.documentId)}
            />
            <div
              className={cn(
                "flex min-w-0 flex-1 items-start gap-1",
                grid && "p-2",
              )}
            >
              <div className="min-w-0 flex-1">
                {/* The link covers the tile or row; the menu stays above it. */}
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="line-clamp-2 rounded-sm text-sm leading-5 font-medium wrap-anywhere text-text outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                  >
                    {document.title}
                    <span className="sr-only"> {t("opensInTab")}</span>
                  </a>
                ) : (
                  // Not a link until there is somewhere to go.
                  <span
                    aria-busy="true"
                    className="line-clamp-2 text-sm leading-5 font-medium wrap-anywhere text-muted"
                  >
                    {document.title}
                  </span>
                )}
                <p className="text-xs leading-4 wrap-anywhere text-muted">
                  {[t(`kinds.${document.kind}`), document.revision]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="text-xs leading-4 wrap-anywhere text-muted">
                  {[
                    document.siteName,
                    document.productName,
                    format.dateTime(document.createdAt, {
                      dateStyle: "medium",
                    }),
                    document.createdBy,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {actions.length ? (
                <div className="relative z-10 -mr-1 shrink-0">
                  <ActionMenu actions={actions}>
                    <IconButton
                      variant="ghost"
                      className="text-muted"
                      label={t("actions", { document: document.title })}
                    >
                      <MoreVertical aria-hidden="true" />
                    </IconButton>
                  </ActionMenu>
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Thumbnail({
  document,
  url,
  large,
  onBroken,
}: {
  readonly document: CustomerDocument;
  readonly url: string | undefined;
  readonly large: boolean;
  readonly onBroken: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  const image = document.mimeType.startsWith("image/");
  const Icon = image ? Images : FileText;
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden bg-raised text-muted",
        large ? "aspect-4/3 w-full" : "size-12 rounded-md",
        document.superseded && "opacity-60",
      )}
    >
      {image && !url ? (
        <Skeleton className="size-full" />
      ) : image && failed !== url ? (
        // oxlint-disable-next-line nextjs/no-img-element -- a signed private file
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onError={() => {
            setFailed(url);
            onBroken();
          }}
        />
      ) : (
        <Icon aria-hidden="true" className={large ? "size-8" : "size-5"} />
      )}
    </span>
  );
}
