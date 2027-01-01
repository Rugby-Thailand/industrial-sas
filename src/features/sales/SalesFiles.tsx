"use client";

import type { FunctionReturnType } from "convex/server";
import { FileText, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import type { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  DOCUMENT_TYPES,
  isDocumentFile,
  RECORD_LIMITS,
} from "../../../convex/model/customers/records";
import { Chip } from "./parts";
import { refused, useSalesCommand, type SalesAnswer } from "./useSalesCommand";

/** A drawing can be 15 MB on a slow connection. */
const UPLOAD_TIMEOUT_MS = 180_000;

type FileId = Id<"customerDocuments">;
interface SalesFile {
  readonly documentId: FileId;
  readonly title: string;
  /** The customer has it already, so it stays. */
  readonly sent?: boolean | undefined;
}
/** The writes of the record the files belong to. */
export interface FileWrites<Done> {
  readonly start: (file: {
    readonly title: string;
    readonly contentType: string;
    readonly size: number;
  }) => Promise<StartAnswer>;
  readonly finish: (ids: FileIds) => Promise<SalesAnswer<Done>>;
  readonly remove: (ids: FileIds) => Promise<SalesAnswer<Done>>;
  readonly sign: (
    documentIds: readonly FileId[],
  ) => Promise<
    | { readonly ok: true; readonly value: readonly { readonly url: string }[] }
    | { readonly ok: false }
  >;
}
interface FileIds {
  readonly requestId: string;
  readonly documentId: FileId;
}
type StartAnswer = FunctionReturnType<typeof api.sales.files.start>;

/** The files of a quotation or an order, and one more in two taps. */
export function SalesFiles<Done>({
  scope,
  files,
  writes,
  mayAdd,
  label,
}: {
  /** The record, for a retry that lands once. */
  readonly scope: string;
  readonly files: readonly SalesFile[];
  readonly writes: FileWrites<Done>;
  readonly mayAdd: boolean;
  /** What a new file is here, such as "Their drawing". */
  readonly label: string;
}) {
  const t = useTranslations("Sales.files");
  const command = useSalesCommand<Done>(`files:${scope}`);
  const open = useOpenFile(writes.sign);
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
  ): Promise<SalesAnswer<Done>> {
    if (arrived.current?.key !== key) {
      const started = await writes.start({
        title: file.name.replace(/\.[^.]+$/u, "").slice(0, RECORD_LIMITS.title),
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
    const answer = await writes.finish({
      requestId,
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
                      writes.remove({
                        requestId,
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
function useOpenFile(sign: FileWrites<unknown>["sign"]) {
  const [opening, setOpening] = useState<string>();
  const [failed, setFailed] = useState(false);
  return {
    opening,
    failed,
    open: (file: Pick<SalesFile, "documentId">) => {
      setFailed(false);
      setOpening(file.documentId);
      // A tab opened after the answer would be blocked as a pop-up.
      const tab = window.open("", "_blank");
      if (tab) tab.opener = null;
      void sign([file.documentId])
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
