"use client";

import { useTranslations } from "next-intl";
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useMutation } from "@/lib/convex/react";
import { PHOTO_TYPES } from "../../../../convex/model/customerLine/chats";
import type { Sending } from "../answer/answerStore";
import { refusalWords, useSender, useTimes } from "../chatWords";
import { lineWrites, refusalIn, type Chat, type ChatMessage } from "../lineApi";
import { MessageRow } from "./MessageRow";
import { daysOf, goesOn, mayBeProblem, numbersOf } from "./messageRows";
import type { useMessages } from "./useMessages";

/** An answer that is not in the chat yet, drawn as it will be there. */
const asMessage = ({ clientId, text, files, at }: Sending): ChatMessage => ({
  _id: clientId as ChatMessage["_id"],
  at,
  from: "STAFF",
  kind:
    files.length === 0
      ? "TEXT"
      : PHOTO_TYPES.includes(files[0]!.type)
        ? "IMAGE"
        : "FILE",
  by: null,
  mine: true,
  clientId,
  ...(text ? { text } : {}),
  files: files.map(({ name, type, size }) => ({
    state: "READY" as const,
    name,
    type,
    size,
  })),
  deleted: false,
  state: "WAITING",
});

/**
 * The messages of a chat, the newest at the end, a line for each day. A chat
 * can be long, so they are drawn again only when they change.
 */
export const Messages = memo(function Messages({
  chat,
  messages,
  sending,
  mayAnswer,
  seen,
  onAnswered,
  onProblem,
  opensPapers,
  opensDeliveries,
}: {
  readonly chat: Pick<Chat, "_id" | "kind" | "lineName">;
  readonly messages: ReturnType<typeof useMessages>;
  readonly sending: readonly Sending[];
  /** The reader may answer, and the chat can be answered. */
  readonly mayAnswer: boolean;
  /** The last message that was on the screen. */
  readonly seen: RefObject<string | undefined>;
  /** A colleague answered meanwhile, which is to be read first. */
  readonly onAnswered: () => void;
  /** Saves a problem from a message. Missing: this reader cannot. */
  readonly onProblem: ((messageId: string) => void) | undefined;
  readonly opensPapers: boolean;
  readonly opensDeliveries: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const times = useTimes();
  const senderOf = useSender(chat);
  const again = useAgain(chat, seen, onAnswered);
  const { rows, more, loading, olderFailed, askOlder } = messages;
  const numbers = useMemo(() => numbersOf(rows), [rows]);
  const all = useMemo(() => {
    const here = new Set(rows.map(({ clientId }) => clientId));
    return [
      ...rows,
      ...sending.filter(({ clientId }) => !here.has(clientId)).map(asMessage),
    ];
  }, [rows, sending]);
  const { dayOf } = times;
  const days = useMemo(() => daysOf(all, dayOf), [all, dayOf]);
  return (
    <>
      <div className="flex min-h-10 items-center justify-center text-xs text-muted">
        {more ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={askOlder}
          >
            {loading ? <Spinner aria-hidden="true" /> : null}
            {t(
              loading
                ? "thread.olderLoading"
                : olderFailed
                  ? "thread.olderFailed"
                  : "thread.older",
            )}
          </Button>
        ) : (
          t(all.length === 0 ? "empty.messages" : "thread.start")
        )}
      </div>
      <ol className="pb-2">
        {days.map(({ day, from, to }) => (
          <li key={day}>
            <p className="sticky top-0 z-10 flex justify-center pt-2 pb-0.5">
              <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-muted">
                {times.day(day)}
              </span>
            </p>
            <ol className="flex flex-col">
              {all.slice(from, to).map((message, place) => {
                const index = from + place;
                const next = all[index + 1];
                const first = place === 0 || !goesOn(all[index - 1], message);
                return (
                  <MessageRow
                    // One that is sent keeps its place when the chat has it.
                    key={message.clientId ?? message._id}
                    message={message}
                    kind={chat.kind}
                    sender={senderOf(message, numbers)}
                    named={
                      first &&
                      !message.mine &&
                      (chat.kind === "GROUP" || message.from !== "CUSTOMER")
                    }
                    first={first}
                    last={index === to - 1 || !goesOn(message, next)}
                    time={times.time(message.at)}
                    when={times.full(message.at)}
                    onAgain={mayAnswer ? again.send : undefined}
                    sending={again.going === message._id}
                    failure={
                      again.failed?.messageId === message._id
                        ? again.failed.words
                        : undefined
                    }
                    onProblem={mayBeProblem(message) ? onProblem : undefined}
                    marked={
                      message.savedAsProblem === true &&
                      !(next?.savedAsProblem && goesOn(message, next))
                    }
                    opensPapers={opensPapers}
                    opensDeliveries={opensDeliveries}
                  />
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </>
  );
});

/**
 * Sends a failed answer again. One at a time, as each tap could be a message.
 * When a colleague was faster it waits for another tap.
 */
function useAgain(
  { _id: chatId, kind }: Pick<Chat, "_id" | "kind">,
  seen: RefObject<string | undefined>,
  onAnswered: () => void,
) {
  const t = useTranslations("CustomerLine");
  const again = useMutation(lineWrites.again);
  const [going, setGoing] = useState<string>();
  const [failed, setFailed] = useState<{
    readonly messageId: string;
    readonly words: string;
  }>();
  const busy = useRef(false);
  const send = useCallback(
    async (id: string) => {
      if (busy.current) return;
      busy.current = true;
      setGoing(id);
      setFailed(undefined);
      const messageId = id as ChatMessage["_id"];
      const refusal = await again({
        chatId,
        messageId,
        seen: (seen.current ?? id) as ChatMessage["_id"],
      }).then(refusalIn, () => ({ code: "UNKNOWN" }));
      busy.current = false;
      setGoing(undefined);
      if (refusal === null) return;
      if (refusal.code === "ANSWERED_ALREADY") onAnswered();
      setFailed({ messageId, words: refusalWords(t, kind, refusal) });
    },
    [again, chatId, kind, seen, onAnswered, t],
  );
  return { going, failed, send };
}
