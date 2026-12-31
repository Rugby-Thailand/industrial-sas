"use client";

import { useMutation } from "convex/react";
import { FileText, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  DOCUMENT_TYPES,
  isDocumentFile,
  RECORD_LIMITS,
} from "../../../convex/model/customers/records";
import { Chip } from "./parts";
import {
  salesWrites,
  type QuotationDetail,
  type QuotationFile,
} from "./salesApi";
import { refused, useSalesCommand, type SalesAnswer } from "./useSalesCommand";

/** A drawing can be 15 MB on a slow connection. */
const UPLOAD_TIMEOUT_MS = 180_000;

/** The files of a quotation, and one more in two taps. */
export function QuotationFiles({
  quotation,
  mayAdd,
  label,
}: {
  readonly quotation: QuotationDetail;
  readonly mayAdd: boolean;
  /** What a new file is here, such as "Their drawing". */
  readonly label: string;
}) {
  const t = useTranslations("Sales.files");
  const { quotationId, files } = quotation;
  const start = useMutation(salesWrites.startFile);
  const finish = useMutation(salesWrites.finishFile);
  const remove = useMutation(salesWrites.removeFile);
  const command = useSalesCommand(`files:${quotationId}`);
  const open = useOpenFile(quotationId);
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController>(undefined);
  // A file that arrived is only finished on a retry, never sent twice.
  const arrived = useRef<{
    readonly key: string;
    readonly documentId: Id<"customerDocuments">;
  }>(undefined);
  useEffect(() => () => upload.current?.abort(), []);

  async function add(
    file: File,
    key: string,
    requestId: string,
  ): Promise<SalesAnswer> {
    if (arrived.current?.key !== key) {
      const started = await start({
        quotationId,
        title: file.name.replace(/\.[^.]+$/u, "").slice(0, RECORD_LIMITS.title),
        kind: "DRAWING",
        contentType: file.type,
        size: file.size,
      });
      if (!started.ok) return started;
      const target = started.value;
      if (target.status === "limited") return refused("UPLOAD_LIMITED");
      if (target.status === "refused") return refused(target.code);
      upload.current?.abort();
      const { signal } = (upload.current = new AbortController());
      try {
        await uploadSignedFile(target, file, signal, UPLOAD_TIMEOUT_MS);
      } catch {
        return refused("UPLOAD_FAILED");
      }
      arrived.current = { key, documentId: target.documentId };
    }
    const answer = await finish({
      requestId,
      quotationId,
      documentId: arrived.current.documentId,
    });
    if (answer.ok) arrived.current = undefined;
    return answer;
  }

  if (!mayAdd && files.length === 0) return null;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {files.map((file) => (
          <span key={file.documentId} className="flex max-w-full items-center">
            <Chip
              className="max-w-full min-w-0 shrink"
              pending={open.opening === file.documentId}
              onClick={() => open.open(file)}
            >
              <FileText aria-hidden="true" />
              <span className="truncate">{file.title}</span>
            </Chip>
            {mayAdd && !file.sent ? (
              <IconButton
                label={t("remove", { file: file.title })}
                pending={command.doing(`remove:${file.documentId}`)}
                onClick={() =>
                  void command.run(
                    `remove:${file.documentId}`,
                    file.documentId,
                    (requestId) =>
                      remove({
                        requestId,
                        quotationId,
                        documentId: file.documentId,
                      }),
                  )
                }
              >
                <X aria-hidden="true" />
              </IconButton>
            ) : null}
          </span>
        ))}
        {mayAdd ? (
          <>
            <Chip
              pending={command.doing("add")}
              pendingLabel={t("sending")}
              onClick={() => input.current?.click()}
            >
              <Plus aria-hidden="true" />
              {label}
            </Chip>
            <input
              ref={input}
              type="file"
              hidden
              aria-label={label}
              accept={DOCUMENT_TYPES.join(",")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                if (!isDocumentFile(file.type, file.size)) {
                  command.fail("FILE_KIND");
                  return;
                }
                const key = `${file.name}:${file.size}:${file.lastModified}`;
                void command.run("add", key, (requestId) =>
                  add(file, key, requestId),
                );
              }}
            />
          </>
        ) : null}
      </div>
      <ErrorNotice
        message={
          command.failure?.message ?? (open.failed ? t("notOpened") : null)
        }
      />
    </div>
  );
}

/** Opens a file in a new tab, with a link that is good for a short while. */
function useOpenFile(quotationId: Id<"salesQuotations">) {
  const sign = useMutation(salesWrites.signFiles);
  const [opening, setOpening] = useState<string>();
  const [failed, setFailed] = useState(false);
  return {
    opening,
    failed,
    open: (file: Pick<QuotationFile, "documentId">) => {
      setFailed(false);
      setOpening(file.documentId);
      // A tab opened after the answer would be blocked as a pop-up.
      const tab = window.open("", "_blank");
      if (tab) tab.opener = null;
      void sign({ quotationId, documentIds: [file.documentId] })
        .then((answer) => {
          const url = answer.ok ? answer.value[0]?.url : undefined;
          if (url && tab) tab.location.replace(url);
          else {
            tab?.close();
            setFailed(true);
          }
        })
        .catch(() => {
          tab?.close();
          setFailed(true);
        })
        .finally(() => setOpening(undefined));
    },
  };
}

/** Which files the customer gets with the next version that is sent. */
export function FilesForCustomer({
  quotation,
}: {
  readonly quotation: QuotationDetail;
}) {
  const t = useTranslations("Sales.files");
  const { quotationId, files } = quotation;
  const choose = useMutation(salesWrites.setFileForCustomer);
  const command = useSalesCommand(`files-out:${quotationId}`);
  if (files.length === 0) return null;
  return (
    <div>
      <ul className="divide-y divide-border border-y border-border">
        {files.map(({ documentId, title, toCustomer }) => (
          <li
            key={documentId}
            className="flex min-h-11 items-center justify-between gap-3 text-sm"
          >
            <span className="min-w-0 wrap-anywhere">
              {t("alsoSend", { file: title })}
            </span>
            <AnimatedToggle
              label={t("alsoSend", { file: title })}
              checked={toCustomer}
              disabled={command.busy}
              onChange={(next) =>
                void command.run("out", [documentId, next], (requestId) =>
                  choose({
                    requestId,
                    quotationId,
                    documentId,
                    toCustomer: next,
                  }),
                )
              }
            />
          </li>
        ))}
      </ul>
      <ErrorNotice message={command.failure?.message ?? null} />
    </div>
  );
}
