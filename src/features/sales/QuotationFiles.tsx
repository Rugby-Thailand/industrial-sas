"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { ErrorNotice } from "@/components/ui/Notice";
import { SalesFiles } from "./SalesFiles";
import { salesWrites, type QuotationDetail } from "./salesApi";
import { useSalesCommand } from "./useSalesCommand";

/** The files of a quotation. */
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
  const { quotationId, files } = quotation;
  const start = useMutation(salesWrites.startFile);
  const finish = useMutation(salesWrites.finishFile);
  const remove = useMutation(salesWrites.removeFile);
  const sign = useMutation(salesWrites.signFiles);
  return (
    <SalesFiles
      scope={quotationId}
      files={files}
      mayAdd={mayAdd}
      label={label}
      writes={{
        start: (file) => start({ quotationId, kind: "DRAWING", ...file }),
        finish: (ids) => finish({ quotationId, ...ids }),
        remove: (ids) => remove({ quotationId, ...ids }),
        sign: (documentIds) =>
          sign({ quotationId, documentIds: [...documentIds] }),
      }}
    />
  );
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
