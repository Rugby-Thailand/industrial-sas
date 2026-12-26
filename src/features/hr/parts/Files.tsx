"use client";

import { FileText, FileX, Paperclip, RotateCw, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Spinner } from "@/components/ui/spinner";

import { useHrError } from "../HrShared";
import { FILE_TYPES, type UploadedFile, type Uploads } from "./useUploads";

const LIST = "flex flex-wrap gap-x-4";
const ROW =
  "flex max-w-full min-w-0 items-center gap-1.5 text-sm leading-6 text-text";

/** Choose photos or PDFs; a paperclip alone, or with `text` beside it. */
export function AttachButton({
  text,
  disabled,
  onFiles,
}: {
  readonly text?: string;
  readonly disabled: boolean;
  readonly onFiles: (files: readonly File[]) => void;
}) {
  const t = useTranslations("Hr.files");
  const picker = useRef<HTMLInputElement>(null);
  const label = text ?? t("attach");
  const open = () => picker.current?.click();
  return (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        accept={FILE_TYPES.join(",")}
        className="sr-only"
        tabIndex={-1}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          onFiles(files);
        }}
      />
      {text === undefined ? (
        <IconButton label={label} disabled={disabled} onClick={open}>
          <Paperclip aria-hidden="true" />
        </IconButton>
      ) : (
        <Button
          type="button"
          variant="ghost"
          className="-ml-3 text-link"
          disabled={disabled}
          onClick={open}
        >
          <Paperclip aria-hidden="true" />
          {text}
        </Button>
      )}
    </>
  );
}

/** Files that arrived; the record takes them when it is saved. */
export function FileList({
  files,
  disabled,
  onChange,
}: {
  readonly files: readonly UploadedFile[];
  readonly disabled: boolean;
  readonly onChange: (files: readonly UploadedFile[]) => void;
}) {
  const t = useTranslations("Hr.files");
  return files.length === 0 ? null : (
    <ul className={LIST}>
      {files.map((file) => (
        <li key={file.id} className={ROW}>
          <FileText aria-hidden="true" className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 wrap-anywhere">{file.name}</span>
          <IconButton
            label={t("remove", { name: file.name })}
            disabled={disabled}
            onClick={() => onChange(files.filter(({ id }) => id !== file.id))}
          >
            <X aria-hidden="true" />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

/**
 * Files on their way, and those that did not arrive, each with another try.
 * Below them, why a chosen file was not taken at all.
 */
export function UnsentFiles({
  uploads,
  at,
}: {
  readonly uploads: Uploads;
  /** The list they were chosen for, on a form with several. */
  readonly at?: string;
}) {
  const t = useTranslations("Hr.files");
  const reasonOf = useHrError();
  const files = uploads.unsent.filter((file) => file.at === at);
  const problem = uploads.problem?.at === at ? uploads.problem : null;
  const words = [
    files.some(({ failed }) => failed) ? t("failed") : null,
    problem === null ? null : reasonOf(problem.code),
  ].filter((word) => word !== null);
  return (
    <>
      {files.length === 0 ? null : (
        <ul className={LIST}>
          {files.map(({ key, name, failed }) => (
            <li key={key} className={ROW}>
              {failed ? (
                <FileX aria-hidden="true" className="size-4 text-danger" />
              ) : (
                <Spinner aria-label={t("sending")} />
              )}
              <span className="min-w-0 wrap-anywhere">{name}</span>
              {failed ? (
                <IconButton
                  label={t("again", { name })}
                  onClick={() => uploads.retry(key)}
                >
                  <RotateCw aria-hidden="true" />
                </IconButton>
              ) : null}
              <IconButton
                label={t("remove", { name })}
                onClick={() => uploads.drop(key)}
              >
                <X aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {words.length === 0 ? null : (
        <p role="alert" className="text-sm leading-6 text-danger">
          {words.join(" ")}
        </p>
      )}
    </>
  );
}
