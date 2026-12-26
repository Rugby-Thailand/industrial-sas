"use client";

import { useTranslations } from "next-intl";

import { AttachButton, FileList, UnsentFiles } from "../parts/Files";
import type { UploadedFile, Uploads } from "../parts/useUploads";

/** New files for a document or a letter, beside the ones it has. */
export function AddFiles({
  files,
  saved = 0,
  uploads,
  disabled,
  onChange,
}: {
  readonly files: readonly UploadedFile[];
  /** How many files the record has already. */
  readonly saved?: number;
  readonly uploads: Uploads;
  readonly disabled: boolean;
  readonly onChange: (
    change: (files: readonly UploadedFile[]) => readonly UploadedFile[],
  ) => void;
}) {
  const t = useTranslations("Hr.files");
  return (
    <div>
      <AttachButton
        text={t("attach")}
        disabled={disabled}
        onFiles={(chosen) =>
          uploads.add(chosen, {
            held: saved + files.length,
            onUploaded: (sent) => onChange((now) => [...now, ...sent]),
          })
        }
      />
      <FileList
        files={files}
        disabled={disabled}
        onChange={(next) => onChange(() => next)}
      />
      <UnsentFiles uploads={uploads} />
    </div>
  );
}
