"use client";

import { useEffect, useRef, useState } from "react";

import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import {
  RECORD_FILES,
  type FileLimit,
} from "../../../../convex/model/hr/files";

export interface UploadedFile {
  readonly id: string;
  readonly name: string;
}
export const FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Send files before the request that needs them. A file belongs to its
 * uploader alone until the request is saved.
 */
export function useUploads(limit: FileLimit = RECORD_FILES) {
  const begin = useMutation(hrRefs.beginUpload);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const add = async (
    files: readonly File[],
    /** How many files the record has already. */
    held: number,
    onUploaded: (files: readonly UploadedFile[]) => void,
  ) => {
    if (running.current !== null || files.length === 0) return;
    const wrong = files.some((file) => !FILE_TYPES.includes(file.type))
      ? "ATTACHMENT_TYPE_INVALID"
      : files.some((file) => file.size === 0 || file.size > MAX_BYTES)
        ? "ATTACHMENT_SIZE_INVALID"
        : held + files.length > limit.most
          ? limit.code
          : null;
    setError(wrong);
    if (wrong !== null) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    const done: UploadedFile[] = [];
    try {
      for (const file of files) {
        const outcome = await begin({
          fileName: file.name.slice(-200),
          contentType: file.type,
          size: file.size,
          purpose: "REQUEST",
        });
        const target = outcome.ok ? outcome.value : null;
        if (target?.written !== true) {
          setError(target?.error.code ?? "UPLOAD_FAILED");
          break;
        }
        await uploadSignedFile(
          { uploadUrl: target.uploadUrl, contentType: file.type },
          file,
          controller.signal,
        );
        done.push({ id: target.attachmentId, name: file.name });
      }
    } catch {
      if (!controller.signal.aborted) setError("UPLOAD_FAILED");
    } finally {
      running.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        if (done.length > 0) onUploaded(done);
      }
    }
  };
  return { add, busy, error };
}
