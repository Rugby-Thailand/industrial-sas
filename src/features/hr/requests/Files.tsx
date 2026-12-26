"use client";

import { FileText, Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { FILE_TYPES, type UploadedFile } from "./useUploads";

/** Choose photos or PDFs; a paperclip alone, or with `text` beside it. */
export function AttachButton({
  text,
  busy,
  disabled,
  onFiles,
}: {
  readonly text?: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onFiles: (files: readonly File[]) => void;
}) {
  const t = useTranslations("Hr.requestForm");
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
        disabled={disabled || busy}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          onFiles(files);
        }}
      />
      {text === undefined ? (
        <IconButton
          label={label}
          pending={busy}
          disabled={disabled}
          onClick={open}
        >
          <Paperclip aria-hidden="true" />
        </IconButton>
      ) : (
        <Button
          type="button"
          variant="ghost"
          className="-ml-3 text-link"
          pending={busy}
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

export function FileList({
  files,
  disabled,
  onChange,
}: {
  readonly files: readonly UploadedFile[];
  readonly disabled: boolean;
  readonly onChange: (files: readonly UploadedFile[]) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  return files.length === 0 ? null : (
    <ul className="flex flex-wrap gap-x-4">
      {files.map((file) => (
        <li
          key={file.id}
          className="flex max-w-full min-w-0 items-center gap-1.5 text-sm leading-6 text-text"
        >
          <FileText aria-hidden="true" className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 wrap-anywhere">{file.name}</span>
          <IconButton
            label={t("removeFile", { name: file.name })}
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
