"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorNotice } from "@/components/ui/Notice";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import type { useOrderCommand } from "./useOrderCommand";

interface Props {
  readonly title: string;
  readonly dirty: boolean;
  readonly discard: () => void;
  readonly command: ReturnType<typeof useOrderCommand>;
  /** The words of the one button. */
  readonly send: string;
  /** What is typed can be sent. */
  readonly ready: boolean;
  /** Sends it, and calls `done` when it was taken. */
  readonly onSend: (done: () => void) => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/**
 * A few fields and one write, over the page that follows an order. Back and
 * the cross close it first, typed work is asked about, and a refusal stays
 * with the fields.
 */
export function FollowDialog(props: Props) {
  const app = useTranslations("SalesOrders");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        size="sm"
        closeLabel={app("cancel")}
        aria-describedby={undefined}
      >
        <Form {...props} />
      </DialogContent>
    </Dialog>
  );
}

/** Inside the dialog, so that closing it asks about what is typed here. */
function Form({
  title,
  dirty,
  discard,
  command,
  send,
  ready,
  onSend,
  onClose,
  children,
}: Props) {
  const app = useTranslations("SalesOrders");
  const draft = useNavigationDraft({
    dirty,
    pending: command.busy,
    discard,
  });
  const finish = useFinishSaved(
    dirty ? draft : undefined,
    command.busy,
    onClose,
  );
  return (
    <form
      data-fields=""
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !command.busy) onSend(finish);
      }}
      className="grid gap-3"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      {children}
      <ErrorNotice message={command.failure?.message ?? null} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={command.busy}>
            {app("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={!ready}
          pending={command.busy}
          pendingLabel={app("saving")}
        >
          {send}
        </Button>
      </DialogFooter>
    </form>
  );
}
