"use client";

import { useCallback, useSyncExternalStore } from "react";

import { useDraftKey } from "@/hooks/useDraftKey";
import { CHAT_ANSWER_DRAFTS } from "@/lib/browser/actorDrafts";
import { useMutation } from "@/lib/convex/react";
import { uploadSignedFile } from "@/lib/uploadSignedFile";
import {
  lineWrites,
  refusalIn,
  type ChatMessage,
  type Refusal,
} from "../lineApi";
import {
  isFilled,
  noBox,
  readBox,
  sendBox,
  settleBox,
  subscribeBoxes,
  type PutFile,
} from "./answerStore";
import { prepareFile } from "./prepareFile";

/** 15 MB over a weak mobile connection. */
const UPLOAD_MS = 180_000;

/** All that is in a box, for the box itself: each key draws it again. */
export const useBox = (key: string | null) =>
  useSyncExternalStore(subscribeBoxes, () => readBox(key), noBox);
/** The answers on their way, for the chat: it does not follow the words. */
export const useSending = (key: string | null) =>
  useSyncExternalStore(
    subscribeBoxes,
    () => readBox(key).sending,
    () => noBox().sending,
  );
export const useHasDraft = (key: string | null) =>
  useSyncExternalStore(
    subscribeBoxes,
    () => isFilled(readBox(key)),
    () => false,
  );

/**
 * What somebody prepared for this chat. It belongs to the chat and the person:
 * whatever else is opened meanwhile, it can only go to this one.
 */
export function useAnswerBox(chatId: string, rows: readonly ChatMessage[]) {
  const key = useDraftKey(`${CHAT_ANSWER_DRAFTS}:${chatId}`);
  const startFile = useMutation(lineWrites.startFile);
  const finishFile = useMutation(lineWrites.finishFile);
  const dispatch = useMutation(lineWrites.send);

  const put: PutFile = async (original) => {
    const ready = await prepareFile(original);
    if ("code" in ready) return ready;
    const { file, preview } = ready;
    const started = await startFile({
      chatId,
      name: file.name,
      contentType: file.type,
      size: file.size,
      ...(preview
        ? { preview: { contentType: preview.type, size: preview.size } }
        : {}),
    });
    if (!started.ok) return { code: "FORBIDDEN" };
    if ("code" in started.value) return { code: started.value.code };
    const { fileId, uploadUrl, previewUrl } = started.value;
    const { signal } = new AbortController();
    const send = (url: string, part: File) =>
      uploadSignedFile(
        { uploadUrl: url, contentType: part.type },
        part,
        signal,
        UPLOAD_MS,
      );
    await Promise.all([
      send(uploadUrl, file),
      preview && previewUrl ? send(previewUrl, preview) : null,
    ]);
    const finished = await finishFile({ chatId, fileId });
    if (!finished.ok) return { code: "FORBIDDEN" };
    return finished.value === null
      ? { fileId, file }
      : { code: finished.value.code };
  };

  const settle = useCallback(() => {
    if (key === null) return;
    settleBox(key, new Set(rows.flatMap(({ clientId }) => clientId ?? [])));
  }, [key, rows]);

  /** `seen`: the last message that was on the screen. */
  const send = async (seen: string | undefined): Promise<Refusal | null> =>
    key === null
      ? null
      : sendBox(key, async (answer) =>
          refusalIn(
            await dispatch({
              chatId,
              ...answer,
              ...(seen === undefined
                ? {}
                : { seen: seen as ChatMessage["_id"] }),
            }),
          ),
        );

  return { key, put, send, settle };
}
export type AnswerBoxState = ReturnType<typeof useAnswerBox>;
