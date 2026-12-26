"use client";

import { Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { useHrError } from "../HrShared";
import { useSignedFile, type FileRef } from "./useSignedFile";

/** The files of one record. Opening one is recorded. */
export function FileLinks({
  files,
  sign,
}: {
  readonly files: readonly FileRef[];
  readonly sign: (attachmentId: string, requestId: string) => Promise<unknown>;
}) {
  const t = useTranslations("Hr.person");
  const message = useHrError();
  const { open, pending, failed } = useSignedFile(sign);
  if (files.length === 0) return null;
  return (
    <div>
      <ul>
        {files.map((file) => (
          <li key={file.id}>
            <Button
              type="button"
              variant="ghost"
              className="-ml-3 h-auto max-w-full justify-start text-left whitespace-normal text-link dense:-ml-2.5"
              disabled={pending !== null}
              aria-label={t("openFile", { name: file.fileName })}
              onClick={() => void open(file.id)}
            >
              <Paperclip aria-hidden="true" />
              <span className="min-w-0 wrap-anywhere">{file.fileName}</span>
            </Button>
          </li>
        ))}
      </ul>
      {failed === null ? (
        <p className="text-xs leading-5 text-muted">{t("openRecorded")}</p>
      ) : (
        <p role="alert" className="text-xs leading-5 text-danger">
          {message(failed)}
        </p>
      )}
    </div>
  );
}
