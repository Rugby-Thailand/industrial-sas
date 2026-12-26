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
/** What the file is for. Each kind of record takes only its own. */
export type UploadPurpose = "REQUEST" | "EMPLOYEE_DOCUMENT" | "WARNING";
export const FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const MAX_BYTES = 10 * 1024 * 1024;

/** Where the files go: which list, and how many the record holds already. */
export interface UploadPlace {
  readonly at?: string;
  readonly held: number;
  readonly onUploaded: (files: readonly UploadedFile[]) => void;
}
/** A file that is on its way, or that did not arrive. */
export interface UnsentFile {
  readonly key: string;
  readonly name: string;
  readonly at: string | undefined;
  readonly failed: boolean;
}
interface Item extends UnsentFile {
  readonly file: File;
  readonly place: UploadPlace;
  readonly stop: AbortController;
}
class Refused extends Error {}

/** The answer, or a rejection as soon as the file is taken away. */
const unlessStopped = <Value>(signal: AbortSignal, answer: Promise<Value>) =>
  Promise.race([
    answer,
    new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("STOPPED")), {
        once: true,
      }),
    ),
  ]);

/**
 * Send files before the record that needs them, one after the other. A file
 * belongs to its uploader alone until that record is saved.
 */
export function useUploads(
  purpose: UploadPurpose = "REQUEST",
  limit: FileLimit = RECORD_FILES,
) {
  const begin = useMutation(hrRefs.beginUpload);
  const [items, setItems] = useState<readonly Item[]>([]);
  const [problem, setProblem] = useState<{
    readonly code: string;
    readonly at: string | undefined;
  } | null>(null);
  const turn = useRef(Promise.resolve());
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  });
  useEffect(
    () => () => {
      for (const { stop } of latest.current) stop.abort();
    },
    [],
  );

  const forget = (key: string) =>
    setItems((now) => now.filter((item) => item.key !== key));
  const sendOne = async ({ key, file, name, at, place, stop }: Item) => {
    const { signal } = stop;
    if (signal.aborted) return;
    try {
      const id = await unlessStopped(
        signal,
        (async () => {
          const outcome = await begin({
            fileName: name.slice(-200),
            contentType: file.type,
            size: file.size,
            purpose,
          });
          if (!outcome.ok) throw new Error("UPLOAD_FAILED");
          const target = outcome.value;
          if (target.written !== true) throw new Refused(target.error.code);
          await uploadSignedFile(
            { uploadUrl: target.uploadUrl, contentType: file.type },
            file,
            signal,
          );
          return target.attachmentId as string;
        })(),
      );
      forget(key);
      place.onUploaded([{ id, name }]);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Refused) {
        // Sending the same file again gets the same answer.
        forget(key);
        setProblem({ code: error.message, at });
      } else
        setItems((now) =>
          now.map((item) =>
            item.key === key ? { ...item, failed: true } : item,
          ),
        );
    }
  };
  const send = (item: Item) => {
    turn.current = turn.current.then(() => sendOne(item));
  };

  const add = (files: readonly File[], place: UploadPlace) => {
    if (files.length === 0) return;
    const wrong = files.some((file) => !FILE_TYPES.includes(file.type))
      ? "ATTACHMENT_TYPE_INVALID"
      : files.some((file) => file.size === 0 || file.size > MAX_BYTES)
        ? "ATTACHMENT_SIZE_INVALID"
        : place.held + items.length + files.length > limit.most
          ? limit.code
          : null;
    setProblem(wrong === null ? null : { code: wrong, at: place.at });
    if (wrong !== null) return;
    const added = files.map((file) => ({
      key: crypto.randomUUID(),
      name: file.name,
      at: place.at,
      failed: false,
      file,
      place,
      stop: new AbortController(),
    }));
    setItems((now) => [...now, ...added]);
    for (const item of added) send(item);
  };
  const retry = (key: string) => {
    const item = items.find((one) => one.key === key);
    if (!item?.failed) return;
    const again = { ...item, failed: false };
    setItems((now) => now.map((one) => (one.key === key ? again : one)));
    send(again);
  };
  const drop = (key: string) => {
    items.find((item) => item.key === key)?.stop.abort();
    forget(key);
  };
  return {
    add,
    retry,
    drop,
    unsent: items as readonly UnsentFile[],
    /** Why a chosen file was not taken at all, and where it was chosen. */
    problem,
    busy: items.some(({ failed }) => !failed),
    /** Nothing is on its way, and nothing waits for another try. */
    settled: items.length === 0,
  };
}
export type Uploads = ReturnType<typeof useUploads>;
