"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  NewProblemSheet,
  useRecordEditor,
  type ProblemStart,
} from "@/features/customers";
import { useCan } from "@/hooks/useCan";
import { useMutation } from "@/lib/convex/react";
import { useTimes } from "../chatWords";
import { lineWrites, type ChatMessage, type OpenChat } from "../lineApi";
import { photoOnItsWay, takenAlong } from "./messageRows";

/**
 * "Save as problem": the form of the customers' problems, over the chat and
 * filled with a message and what the same person wrote around it.
 */
export function useSaveAsProblem(
  chat: OpenChat,
  rows: readonly ChatMessage[],
): {
  /** Missing: this reader may not change customers. */
  readonly save: ((messageId: string) => void) | undefined;
  readonly sheet: ReactNode;
} {
  const mayEdit = useCan("customers", "update");
  const { dayOf } = useTimes();
  const files = useMutation(lineWrites.files);
  const { control, edit } = useRecordEditor();
  const [from, setFrom] = useState<{
    readonly start: ProblemStart;
    readonly messages: readonly ChatMessage[];
  }>();

  // The same function for every row, however the chat goes on.
  const now = useRef({ chat, rows, dayOf, edit });
  useEffect(() => {
    now.current = { chat, rows, dayOf, edit };
  });
  const save = useCallback((messageId: string) => {
    const { chat, rows, dayOf, edit } = now.current;
    const messages = takenAlong(rows, messageId);
    const chosen = messages.find(({ _id }) => _id === messageId);
    if (!chosen) return;
    const { customer } = chat;
    setFrom({
      messages,
      start: {
        // Nothing can be saved for one that is archived.
        ...(customer && !customer.archived ? { customer } : {}),
        words: messages.flatMap(({ text }) => text ?? []).join("\n"),
        receivedOn: dayOf(chosen.at),
      },
    });
    edit(messageId);
  }, []);

  // The customer can still delete one in LINE while the form is open.
  const current = useMemo(
    () => new Map(rows.map((row) => [row._id, row])),
    [rows],
  );
  const messages = (from?.messages ?? [])
    .map((message) => current.get(message._id) ?? message)
    .filter(({ deleted }) => !deleted);
  const start = from && {
    ...from.start,
    chat: {
      messages: messages.map((message) => {
        const photo = photoOnItsWay(message);
        return { messageId: message._id, ...(photo ? { photo } : {}) };
      }),
      // One that is too large or gone is not in the chat either.
      otherFiles: messages.filter(
        (message) =>
          !photoOnItsWay(message) &&
          message.files.some(
            ({ state }) => state === "READY" || state === "LOADING",
          ),
      ).length,
      signPhotos: async (ids: readonly string[]) => {
        const answer = await files({
          chatId: chat._id,
          messageIds: ids as ChatMessage["_id"][],
        });
        return answer.ok
          ? {
              ok: true as const,
              value: answer.value.map(({ messageId, url }) => ({
                documentId: messageId,
                url,
              })),
            }
          : { ok: false as const };
      },
    },
  };
  return {
    save: mayEdit ? save : undefined,
    sheet: start ? <NewProblemSheet control={control} start={start} /> : null,
  };
}
