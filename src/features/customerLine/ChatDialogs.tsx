"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/ui/Notice";
import { CustomerPicker } from "@/features/customers";
import { useMutation } from "@/lib/convex/react";
import { CHAT_LIMITS } from "../../../convex/model/customerLine/chats";
import { instantOf, usualTimes } from "./answer/reminderTimes";
import { useTimes, useTimezone } from "./chatWords";
import { lineWrites, type Chat } from "./lineApi";
import { useChatCommand } from "./useChatCommand";

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Nobody said yet whose chat it is. */
export function WhichCustomer({
  onChoose,
  onNotCustomer,
}: {
  readonly onChoose: () => void;
  readonly onNotCustomer: () => void;
}) {
  const t = useTranslations("CustomerLine.manage");
  return (
    <section
      aria-label={t("which")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-raised px-3 py-1.5"
    >
      <h3 className="min-w-0 flex-auto text-sm font-semibold">{t("which")}</h3>
      <div className="flex gap-1.5">
        <Button variant="outline" size="sm" onClick={onChoose}>
          {t("none")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onNotCustomer}>
          {t("notCustomer")}
        </Button>
      </div>
    </section>
  );
}

/**
 * The customer of a chat. For one that has none yet the choice is the answer;
 * another customer is saved with a second tap, as it moves the chat.
 */
export function ChooseCustomer({
  chat,
  ...dialog
}: DialogProps & { readonly chat: Chat }) {
  const t = useTranslations("CustomerLine");
  const link = useMutation(lineWrites.link);
  const command = useChatCommand(`link:${chat._id}`);
  const done = useRef<DialogCompletionHandle>(null);
  // As it was when the dialog opened, also while it closes again.
  const [was] = useState<string>(chat.customer?.customerId ?? "");
  const [first] = useState(chat.state === "NEW");
  const [customerId, setCustomerId] = useState(was);
  const save = (next: string) =>
    void command.run(
      () =>
        link({
          chatId: chat._id,
          expectedVersion: chat.version,
          customerId: next,
        }),
      () => command.complete(() => done.current?.complete(() => undefined)),
    );
  return (
    <Dialog {...dialog} backPending={command.busy} completionRef={done}>
      <DialogContent size="sm" closeLabel={t("close")}>
        <DialogHeader>
          <DialogTitle>
            {t(first ? "manage.which" : "manage.changeTitle")}
          </DialogTitle>
        </DialogHeader>
        <CustomerPicker
          label={t("beside.title")}
          value={customerId}
          onChange={(next) => {
            setCustomerId(next);
            if (first && next !== "") save(next);
          }}
          unlinkedLabel={t("manage.none")}
          searchPlaceholder={t("manage.search")}
          disabled={command.busy}
          enabled={dialog.open}
          testId="chat-customer"
        />
        <ErrorNotice message={command.error} />
        <DialogFooter className="flex-col">
          <DialogClose asChild>
            <Button variant="outline" disabled={command.busy}>
              {t("cancel")}
            </Button>
          </DialogClose>
          {first ? null : (
            <Button
              pending={command.busy}
              pendingLabel={t("saving")}
              disabled={customerId === "" || customerId === was}
              onClick={() => save(customerId)}
            >
              {t("save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RenameChat({
  chat,
  ...dialog
}: DialogProps & { readonly chat: Chat }) {
  const t = useTranslations("CustomerLine");
  const rename = useMutation(lineWrites.rename);
  const command = useChatCommand(`rename:${chat._id}`);
  const done = useRef<DialogCompletionHandle>(null);
  const id = useId();
  const [name, setName] = useState(chat.name ?? "");
  return (
    <Dialog {...dialog} backPending={command.busy} completionRef={done}>
      <DialogContent size="sm" closeLabel={t("close")}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void command.run(
              () =>
                rename({
                  chatId: chat._id,
                  expectedVersion: chat.version,
                  name: name.trim(),
                }),
              () =>
                command.complete(() => done.current?.complete(() => undefined)),
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("manage.renameTitle")}</DialogTitle>
          </DialogHeader>
          <FormField
            id={id}
            label={t("manage.renameTitle")}
            srOnlyLabel
            hint={t("manage.renameHint")}
          >
            {(props) => (
              <Input
                {...props}
                value={name}
                maxLength={CHAT_LIMITS.name}
                placeholder={chat.customer?.name}
                disabled={command.busy}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </FormField>
          <ErrorNotice message={command.error} />
          <DialogFooter className="flex-col">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={command.busy}>
                {t("cancel")}
              </Button>
            </DialogClose>
            <Button
              type="submit"
              pending={command.busy}
              pendingLabel={t("saving")}
              disabled={name.trim() === (chat.name ?? "")}
            >
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** It deletes the chat, so it is asked once more. */
export function NotACustomer({
  chat,
  onLeaving,
  onDone,
  ...dialog
}: DialogProps & {
  readonly chat: Chat;
  /** The chat is gone before this dialog has closed; keep the page until then. */
  readonly onLeaving: (leaving: boolean) => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const notCustomer = useMutation(lineWrites.notCustomer);
  const command = useChatCommand(`not-customer:${chat._id}`);
  const done = useRef<DialogCompletionHandle>(null);
  return (
    <ConfirmDialog
      {...dialog}
      title={t("manage.notCustomerTitle")}
      description={t(
        chat.kind === "GROUP"
          ? "manage.notCustomerGroup"
          : "manage.notCustomerPerson",
      )}
      error={command.error}
      cancelLabel={t("cancel")}
      confirmLabel={t("manage.notCustomerConfirm")}
      pendingLabel={t("manage.deleting")}
      tone="destructive"
      pending={command.busy}
      completionRef={done}
      testId="not-a-customer"
      onConfirm={() => {
        let gone = false;
        onLeaving(true);
        void command
          .run(
            () =>
              notCustomer({ chatId: chat._id, expectedVersion: chat.version }),
            () => {
              gone = true;
              command.complete(() => done.current?.complete(onDone));
            },
          )
          .then(() => {
            if (!gone) onLeaving(false);
          });
      }}
    />
  );
}

/** Any time to come back to a chat. */
export function ReminderTime({
  onChoose,
  ...dialog
}: DialogProps & { readonly onChoose: (at: number) => void }) {
  const t = useTranslations("CustomerLine");
  const timezone = useTimezone();
  const { today, dayOf } = useTimes();
  const id = useId();
  const done = useRef<DialogCompletionHandle>(null);
  const [date, setDate] = useState(() =>
    dayOf(usualTimes(timezone, Date.now()).tomorrow),
  );
  const [time, setTime] = useState("09:00");
  const [late, setLate] = useState(false);
  return (
    <Dialog {...dialog} completionRef={done}>
      <DialogContent size="sm" closeLabel={t("close")}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const at = instantOf(timezone, date, time);
            const now = Date.now();
            if (
              at === null ||
              at <= now ||
              at > now + CHAT_LIMITS.remindWithinMs
            )
              return setLate(true);
            done.current?.complete(() => onChoose(at));
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("answer.remind")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <FormField id={`${id}-date`} label={t("answer.date")} required>
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  min={today}
                  value={date}
                  onChange={(event) => {
                    setLate(false);
                    setDate(event.target.value);
                  }}
                />
              )}
            </FormField>
            <FormField id={`${id}-time`} label={t("answer.time")} required>
              {(props) => (
                <Input
                  {...props}
                  type="time"
                  value={time}
                  onChange={(event) => {
                    setLate(false);
                    setTime(event.target.value);
                  }}
                />
              )}
            </FormField>
          </div>
          <ErrorNotice message={late ? t("errors.INVALID_TIME") : null} />
          <DialogFooter className="flex-col">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("cancel")}
              </Button>
            </DialogClose>
            <Button type="submit">{t("answer.set")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
