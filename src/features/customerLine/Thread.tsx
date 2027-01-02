"use client";

import { ArrowDown } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";

import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageBackButton } from "@/components/ui/PageBackButton";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { useMutation, useQuery_experimental } from "@/lib/convex/react";
import { canOpenTarget } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { AnswerBox } from "./answer/AnswerBox";
import {
  addFiles,
  forgetBox,
  hasAnswer,
  readBox,
  setReminder,
} from "./answer/answerStore";
import { useAnswerBox, useHasDraft, useSending } from "./answer/useAnswerBox";
import { useRoom } from "./answer/useRoom";
import { ChatCustomer } from "./ChatCustomer";
import {
  ChooseCustomer,
  NotACustomer,
  ReminderTime,
  RenameChat,
  WhichCustomer,
} from "./ChatDialogs";
import { useChatName, useSender } from "./chatWords";
import {
  hasFailed,
  lineRefs,
  lineWrites,
  valueOf,
  type ChatMessage,
  type OpenChat,
  type Viewer,
} from "./lineApi";
import { FileLinksProvider } from "./thread/fileLinks";
import { Messages } from "./thread/Messages";
import { newestOf, numbersOf } from "./thread/messageRows";
import {
  ThreadHeader,
  ThreadState,
  type ManageDialog,
} from "./thread/ThreadHeader";
import { useAboveKeyboard } from "./thread/useAboveKeyboard";
import { useMessages } from "./thread/useMessages";
import { useSaveAsProblem } from "./thread/useSaveAsProblem";
import { useThreadScroll } from "./thread/useThreadScroll";
import { useChatCommand } from "./useChatCommand";

interface ThreadProps {
  readonly chatId: string;
  readonly viewer: Viewer;
  /** Where Back leads on a phone. Null: the list is beside the chat. */
  readonly back: string | null;
  /** The customer's facts have their own place beside the chat. */
  readonly customerBeside: boolean;
  /** Somebody opened it just now, so the next key they press is for it. */
  readonly takeFocusRef: RefObject<boolean>;
  readonly onClosed: () => void;
}

/** One chat. Mount it again for another one: nothing of this one goes there. */
export function Thread(props: ThreadProps) {
  const { chatId, back } = props;
  const t = useTranslations("CustomerLine");
  const answer = useQuery_experimental({
    query: lineRefs.chat,
    args: { chatId },
  });
  const chat = valueOf(answer);
  const open = chat && chat.state !== "NOT_CUSTOMER" ? chat : undefined;
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  // Whoever deletes a chat closes it; until then it stays on the screen.
  const [leaving, setLeaving] = useState(false);
  const shown = open ?? (leaving ? last : undefined);
  if (shown)
    return <OpenThread {...props} chat={shown} onLeaving={setLeaving} />;
  return (
    <section
      aria-label={t("thread.label")}
      data-covers-page={back === null ? undefined : ""}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas"
    >
      {back === null ? null : (
        <header className="flex min-h-12 items-center border-b border-border bg-surface px-3">
          <PageBackButton fallbackHref={back} />
        </header>
      )}
      <div className="p-3">
        {hasFailed(answer) ? (
          <Notice
            tone="danger"
            title={t("thread.unfinished")}
            body={t("failedHint")}
          />
        ) : chat === undefined ? (
          <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
        ) : (
          <EmptyState title={t("thread.gone")} body={t("thread.goneHint")} />
        )}
      </div>
    </section>
  );
}

function OpenThread({
  chatId,
  chat,
  viewer,
  back,
  customerBeside,
  takeFocusRef,
  onClosed,
  onLeaving,
}: ThreadProps & {
  readonly chat: OpenChat;
  readonly onLeaving: (leaving: boolean) => void;
}) {
  const t = useTranslations("CustomerLine");
  const granted = useGrantedPermissions();
  const maySend = viewer.canSend;
  const mayManage = viewer.canManageGroups;
  const { main, rest } = useChatName()(chat);
  const messages = useMessages(chatId);
  const { rows } = messages;
  const newestId = newestOf(rows)?._id;
  const answer = useAnswerBox(chatId, rows);
  const { key, put, settle } = answer;
  const sending = useSending(key);
  const hasDraft = useHasDraft(key);
  const room = useRoom(chatId);
  const scroll = useThreadScroll({ rows, onNearTop: messages.loadOlder });
  const { seen } = scroll;
  const problem = useSaveAsProblem(chat, rows);
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useAboveKeyboard(section, back !== null);

  // What a reload cut off: the chat knows whether it arrived.
  useEffect(() => {
    if (messages.ready) settle();
  }, [messages.ready, settle]);

  useEffect(() => {
    if (!takeFocusRef.current) return;
    takeFocusRef.current = false;
    // On a phone the field would bring the keyboard over what is to be read.
    (back === null && field.current ? field.current : heading.current)?.focus({
      preventScroll: true,
    });
  }, [takeFocusRef, back]);

  const noAnswer = useMutation(lineWrites.noAnswer);
  const remind = useMutation(lineWrites.remind);
  const command = useChatCommand(`list:${chatId}`);
  /** Since when it waited, for Undo. */
  const [off, setOff] = useState<number>();
  const [dialog, setDialog] = useState<ManageDialog | null>(null);
  // A dialog starts with the chat as it is when it opens.
  const [opened, setOpened] = useState(0);
  const openDialog = (next: ManageDialog) => {
    setOpened((count) => count + 1);
    setDialog(next);
  };
  const dialogOf = (one: ManageDialog) => ({
    open: dialog === one,
    onOpenChange: (open: boolean) => setDialog(open ? one : null),
  });
  const [customerOpen, setCustomerOpen] = useState(false);

  /** A chat can wait without any message: somebody set a time for it. */
  const lastSeen = () => {
    const last = seen.current ?? chat.last?.messageId;
    return last === undefined ? {} : { seen: last as ChatMessage["_id"] };
  };
  function takeOff() {
    void command.run(
      () => noAnswer({ chatId, ...lastSeen() }),
      (value) => {
        if (value && "waitedSince" in value && value.waitedSince !== null)
          setOff(value.waitedSince);
      },
    );
  }
  function undo() {
    if (off === undefined) return;
    void command.run(
      () => noAnswer({ chatId, ...lastSeen(), undo: off }),
      () => setOff(undefined),
    );
  }
  const saveTime = (at: number | null) =>
    void command.run(
      () => remind({ chatId, remindAt: at }),
      () => setOff(undefined),
    );
  /**
   * The time they saved here before they wrote. An answer ends a time that put
   * the chat off, so the one they write now brings it again.
   */
  const [chosen, setChosen] = useState<number>();
  const kept = chosen === chat.remindAt ? chosen : undefined;
  /** With an answer in the box it goes with that; without, it counts at once. */
  function setTime(at: number) {
    if (key === null) return;
    // Nothing leaves a closed chat, and a time in its box would wait for ever.
    if (chat.problem === undefined && hasAnswer(readBox(key)))
      return setReminder(key, at);
    setChosen(at);
    saveTime(at);
  }
  function answerWithoutTime() {
    if (key === null) return;
    setChosen(undefined);
    if (readBox(key).remindAt === undefined) saveTime(null);
    else setReminder(key, undefined);
  }
  async function send() {
    if (key !== null && kept !== undefined && !readBox(key).remindAt)
      setReminder(key, kept);
    setOff(undefined);
    scroll.toEnd();
    const refusal = await answer.send(seen.current);
    // Their answer is in the chat by now, and the next tap has seen it.
    if (refusal?.code === "ANSWERED_ALREADY") scroll.showNewest();
  }

  const drop = (event: DragEvent) => {
    if (!maySend || chat.problem || !event.dataTransfer.types.includes("Files"))
      return;
    event.preventDefault();
    if (event.type === "drop" && key !== null)
      addFiles(key, [...event.dataTransfer.files], put);
  };
  const closed =
    chat.problem === undefined
      ? null
      : chat.problem === "LINE_CHAT_CLOSED"
        ? t(`closed.${chat.kind}`)
        : t.has(`closed.${chat.problem}` as never)
          ? t(`closed.${chat.problem}` as never)
          : t(`why.${chat.problem}`);

  const thread = (
    <section
      ref={section}
      aria-label={main}
      data-covers-page={back === null ? undefined : ""}
      onDragOver={drop}
      onDrop={drop}
      className="z-20 flex min-h-0 min-w-0 flex-1 flex-col bg-canvas"
    >
      <ThreadHeader
        chat={chat}
        back={back}
        headingRef={heading}
        mayManage={mayManage}
        onManage={openDialog}
        onCustomer={customerBeside ? undefined : () => setCustomerOpen(true)}
      />
      {chat.state === "NEW" ? (
        mayManage ? (
          <WhichCustomer
            onChoose={() => openDialog("customer")}
            onNotCustomer={() => openDialog("notCustomer")}
          />
        ) : (
          <p className="border-b border-border bg-raised px-3 py-2 text-sm text-muted">
            {t("manage.nobody")}
          </p>
        )
      ) : null}
      <ThreadState
        chat={chat}
        maySend={maySend}
        off={off !== undefined}
        busy={command.busy}
        onNoAnswer={takeOff}
        onUndo={undo}
        onCancelReminder={() => saveTime(null)}
      />
      {command.error ? (
        <Notice
          tone="danger"
          role="alert"
          title={command.error}
          className="m-2"
        />
      ) : null}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroll.scroller}
          data-thread=""
          onScroll={scroll.onScroll}
          role="log"
          // A page of older messages would be read out too; see below.
          aria-live="off"
          aria-label={t("thread.label")}
          // The arrow keys scroll it.
          tabIndex={0}
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 [overflow-anchor:none] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <div ref={scroll.content} className="mx-auto w-full max-w-3xl">
            {messages.ready ? (
              <FileLinksProvider chatId={chatId} rows={rows}>
                <Messages
                  chat={chat}
                  messages={messages}
                  sending={sending}
                  mayAnswer={maySend && chat.problem === undefined}
                  seen={seen}
                  onAnswered={scroll.showNewest}
                  onProblem={problem.save}
                  opensPapers={canOpenTarget(
                    { key: "sales.quotations" },
                    granted,
                  )}
                  opensDeliveries={canOpenTarget(
                    { key: "planner.palletJobs" },
                    granted,
                  )}
                />
              </FileLinksProvider>
            ) : messages.failed ? (
              <Notice
                tone="danger"
                title={t("thread.unfinished")}
                body={t("failedHint")}
                className="my-3"
              />
            ) : (
              <div className="py-3">
                <LedgerPanelStatus
                  state={{ kind: "LOADING" }}
                  label={t("loading")}
                />
              </div>
            )}
          </div>
        </div>
        {scroll.away ? (
          <ToNewest newestId={newestId} onClick={scroll.toEnd} />
        ) : null}
      </div>
      <NewestSpoken chat={chat} rows={rows} ready={messages.ready} />
      <footer
        className={cn(
          "grid grid-cols-1 gap-1.5 border-t border-border bg-surface px-3 py-2",
          back !== null && "pb-[max(.5rem,env(safe-area-inset-bottom))]",
        )}
      >
        {!maySend ? (
          <p className="text-sm text-muted">{t("closed.readOnly")}</p>
        ) : closed === null ? null : (
          <Notice tone="warning" title={closed} />
        )}
        {maySend && (closed === null || hasDraft) ? (
          <AnswerBox
            fieldRef={field}
            chat={chat}
            name={
              chat.kind === "PERSON" ? (chat.lineName ?? rest[0] ?? main) : main
            }
            answer={answer}
            room={room.room}
            loaded={messages.ready}
            kept={kept}
            onFocus={room.ask}
            onSend={() => void send()}
            onRemind={setTime}
            onNoReminder={answerWithoutTime}
            onOtherTime={() => openDialog("time")}
          />
        ) : null}
      </footer>

      {opened === 0 ? null : (
        <div key={opened} className="contents">
          <RenameChat chat={chat} {...dialogOf("rename")} />
          <ChooseCustomer chat={chat} {...dialogOf("customer")} />
          <NotACustomer
            chat={chat}
            {...dialogOf("notCustomer")}
            onLeaving={onLeaving}
            onDone={() => {
              if (key !== null) forgetBox(key);
              onClosed();
            }}
          />
          <ReminderTime {...dialogOf("time")} onChoose={setTime} />
        </div>
      )}
      {problem.sheet}
      {customerBeside || !chat.customer ? null : (
        <Sheet open={customerOpen} onOpenChange={setCustomerOpen}>
          <SheetContent
            side={back === null ? "right" : "bottom"}
            closeLabel={t("close")}
            aria-describedby={undefined}
            className="max-h-[85dvh] data-[side=right]:max-h-none"
          >
            <SheetHeader>
              <SheetTitle>{t("beside.title")}</SheetTitle>
            </SheetHeader>
            <div className="overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              <ChatCustomer customer={chat.customer} />
            </div>
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
  if (!customerBeside || !chat.customer) return thread;
  return (
    <>
      {thread}
      <aside
        aria-label={t("beside.title")}
        className="w-72 shrink-0 overflow-y-auto border-l border-border bg-surface p-4"
      >
        <ChatCustomer customer={chat.customer} />
      </aside>
    </>
  );
}

/** Back to the newest message, and whether one came meanwhile. */
function ToNewest({
  newestId,
  onClick,
}: {
  readonly newestId: string | undefined;
  readonly onClick: () => void;
}) {
  const t = useTranslations("CustomerLine.thread");
  // Mounted when somebody starts to read further up.
  const [known] = useState(newestId);
  const fresh = newestId !== known;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      aria-label={fresh ? undefined : t("newest")}
      className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full shadow-md"
    >
      <ArrowDown aria-hidden="true" />
      {fresh ? t("newMessages") : null}
    </Button>
  );
}

/** Reads out what somebody else writes while the chat is open, and only that. */
const NewestSpoken = memo(function NewestSpoken({
  chat,
  rows,
  ready,
}: {
  readonly chat: OpenChat;
  readonly rows: readonly ChatMessage[];
  readonly ready: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const senderOf = useSender(chat);
  const newest = newestOf(rows);
  const [first, setFirst] = useState<string | null>();
  if (ready && first === undefined) setFirst(newest?._id ?? null);
  const speaks =
    ready &&
    newest !== undefined &&
    first !== undefined &&
    newest._id !== first &&
    !newest.mine;
  return (
    <p role="status" className="sr-only">
      {speaks
        ? t("preview.from", {
            name: senderOf(newest, numbersOf(rows)),
            text: newest.deleted
              ? t("preview.deleted")
              : (newest.text ?? t(`preview.${newest.kind}`)),
          })
        : ""}
    </p>
  );
});
