"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { PROBLEM_LIMITS } from "../../../convex/model/customers/problems";
import { useMutation } from "@/lib/convex/react";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import { smallerPhoto } from "./smallerPhoto";

const UPLOAD_TIMEOUT_MS = 120_000;

/** A photo that was added now, and where it is on its way. */
export interface NewPhoto {
  readonly key: string;
  /** Of the file here, to show it at once. */
  readonly url: string;
  readonly state: "SENDING" | "SENT" | "FAILED";
}
export interface SentPhoto {
  readonly fileId: Id<"customerDocuments">;
  readonly contentType: string;
}
type Sent =
  | { readonly ok: true; readonly photo: SentPhoto }
  | { readonly ok: false; readonly code: string };

/**
 * The photos added to a problem. Each is sent at once, so Save has little to
 * wait for. One that failed stays, and is sent again by a tap or by Save.
 */
export function useProblemPhotos() {
  const start = useMutation(api.customers.problems.startPhoto);
  const [photos, setPhotos] = useState<readonly NewPhoto[]>([]);
  const files = useRef(
    new Map<
      string,
      { file: File; url: string; stop: AbortController; sent: Promise<Sent> }
    >(),
  );

  async function upload(file: File, signal: AbortSignal): Promise<Sent> {
    try {
      const photo = await smallerPhoto(file);
      const started = await start({
        contentType: photo.type,
        size: photo.size,
      });
      if (!started.ok) return { ok: false, code: "UNKNOWN" };
      const target = started.value;
      if (target.status !== "pending")
        return {
          ok: false,
          code: target.status === "limited" ? "UPLOAD_LIMITED" : "NOT_A_PHOTO",
        };
      await uploadSignedFile(target, photo, signal, UPLOAD_TIMEOUT_MS);
      return {
        ok: true,
        photo: { fileId: target.documentId, contentType: photo.type },
      };
    } catch {
      return { ok: false, code: "UPLOAD_FAILED" };
    }
  }

  const mark = (key: string, state: NewPhoto["state"]) =>
    setPhotos((all) =>
      all.map((photo) => (photo.key === key ? { ...photo, state } : photo)),
    );

  function send(key: string, file: File, url: string) {
    const stop = new AbortController();
    const sent = upload(file, stop.signal).then((answer) => {
      mark(key, answer.ok ? "SENT" : "FAILED");
      return answer;
    });
    files.current.set(key, { file, url, stop, sent });
    return sent;
  }

  /** The uploads that were started, in the order of the files, each until it is taken out. */
  function add(added: readonly File[], room: number = PROBLEM_LIMITS.files) {
    const rows = added
      .filter(({ type }) => type.startsWith("image/"))
      .slice(0, Math.max(0, room))
      .map((file) => ({
        file,
        key: crypto.randomUUID(),
        url: URL.createObjectURL(file),
      }));
    setPhotos((all) => [
      ...all,
      ...rows.map(({ key, url }) => ({ key, url, state: "SENDING" as const })),
    ]);
    return rows.map(({ key, file, url }) => ({
      sent: send(key, file, url),
      isThere: () => files.current.has(key),
    }));
  }

  function forget(key: string) {
    const entry = files.current.get(key);
    if (!entry) return;
    entry.stop.abort();
    URL.revokeObjectURL(entry.url);
    files.current.delete(key);
  }
  function clear() {
    for (const key of [...files.current.keys()]) forget(key);
    setPhotos([]);
  }

  function again(key: string) {
    const entry = files.current.get(key);
    if (!entry) return undefined;
    mark(key, "SENDING");
    return send(key, entry.file, entry.url);
  }

  const end = useEffectEvent(clear);
  useEffect(() => () => end(), []);

  return {
    photos,
    add,
    again,
    clear,
    remove: (key: string) => {
      forget(key);
      setPhotos((all) => all.filter((photo) => photo.key !== key));
    },
    /** Waits for them all, and sends the failed ones once more. */
    allSent: () =>
      Promise.all(
        photos.map(
          ({ key, state }): Promise<Sent> =>
            (state === "FAILED" ? again(key) : files.current.get(key)?.sent) ??
            Promise.resolve({ ok: false, code: "UPLOAD_FAILED" }),
        ),
      ),
  };
}
