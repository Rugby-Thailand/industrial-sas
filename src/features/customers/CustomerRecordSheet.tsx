"use client";

import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { useKeyboardCover } from "@/hooks/useKeyboardCover";
import { cn } from "@/lib/utils";
import { useCustomerCommand, type CustomerCommand } from "./useCustomerCommand";

/** Whether a record's panel or question is open, from `useRecordEditor`. */
export interface RecordSheetControl {
  readonly open: boolean;
  /** Forward in the browser can open it again, so keep what it was editing. */
  readonly onOpenChange: (open: boolean) => void;
  /** Goes up when the record is gone, so Forward can't open it again. */
  readonly revocationEpoch: number;
  /** Closes it for a record that is gone. */
  readonly revoke: () => void;
}
/** A record's panel: how it is opened, and what its form needs. */
export type RecordSheetProps<Form> = {
  readonly control: RecordSheetControl;
} & Form;

const SheetContext = createContext<{
  readonly completion: RefObject<SheetCompletionHandle | null>;
  readonly control: RecordSheetControl;
  /** A write is in flight: the panel can't be closed until it settles. */
  readonly pending: boolean;
  readonly setPending: (pending: boolean) => void;
} | null>(null);

function useRecordSheet() {
  const sheet = useContext(SheetContext);
  if (!sheet) throw new Error("RecordForm needs a CustomerRecordSheet");
  return sheet;
}

/**
 * The side panel every record under a customer is edited in. The form mounts
 * while it is open, so each opening starts from what is saved.
 */
export function CustomerRecordSheet({
  title,
  description,
  draftScope,
  focusPanel = false,
  children,
  ...control
}: RecordSheetControl & {
  readonly title: string;
  readonly description?: string;
  /** Shared with a step inside it, so leaving either asks about the form. */
  readonly draftScope?: string;
  /** When its first control would take something away. */
  readonly focusPanel?: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations("CustomerProfile");
  const completion = useRef<SheetCompletionHandle | null>(null);
  const [pending, setPending] = useState(false);
  const keyboard = useKeyboardCover();
  const opener = useRef<Element | null>(null);
  return (
    <Sheet
      open={control.open}
      onOpenChange={control.onOpenChange}
      completionRef={completion}
      backPending={pending}
      backRevocationEpoch={control.revocationEpoch}
      {...(draftScope === undefined ? {} : { draftScope })}
    >
      <SheetContent
        showCloseButton={!pending}
        className={cn(
          "max-w-lg gap-0 data-[side=right]:w-full",
          // Screen readers say its title; nothing to see on a whole panel.
          focusPanel && "outline-none",
        )}
        // Save stays in sight while somebody types on a phone.
        style={{ paddingBottom: keyboard }}
        closeLabel={t("close")}
        // It has no trigger of its own, so it returns the focus itself.
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement;
          if (!focusPanel) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement) opener.current.focus();
        }}
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{title}</SheetTitle>
          {description ? (
            <SheetDescription>{description}</SheetDescription>
          ) : null}
        </SheetHeader>
        {control.open ? (
          <SheetContext value={{ completion, control, pending, setPending }}>
            {children}
          </SheetContext>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** Which record a sheet edits; null for a new one. Kept after closing. */
export function useRecordEditor<Key = string>() {
  const [state, setState] = useState<{
    open: boolean;
    key: Key | null;
    epoch: number;
  }>({ open: false, key: null, epoch: 0 });
  const control: RecordSheetControl = {
    open: state.open,
    onOpenChange: (open) => setState((last) => ({ ...last, open })),
    revocationEpoch: state.epoch,
    revoke: () =>
      setState((last) => ({ ...last, open: false, epoch: last.epoch + 1 })),
  };
  return {
    key: state.key,
    edit: (key: Key | null) =>
      setState((last) => ({ ...last, open: true, key })),
    control,
  };
}

/**
 * The record a panel is on, kept after it is removed or gets another key, so
 * the panel can finish closing instead of turning into an empty new one.
 */
function useHeldRecord<Row>(
  key: unknown,
  row: Row | undefined,
): Row | undefined {
  const [held, setHeld] = useState({ key, row });
  const next = held.key === key && row === undefined ? held.row : row;
  if (held.key !== key || held.row !== next) setHeld({ key, row: next });
  return next;
}

/** `useRecordEditor` with the row it is on, found by key and held. */
export function useHeldRecordEditor<Row, Key = string>(
  find: (key: Key) => Row | undefined,
) {
  const editor = useRecordEditor<Key>();
  const { key } = editor;
  const row = useHeldRecord(key, key === null ? undefined : find(key));
  return { ...editor, row };
}

/**
 * What is typed, and the saved version it started from. When someone else
 * saves meanwhile the draft stays; `load` replaces it with their version.
 */
export function useRecordDraft<Row extends { readonly version: number }, Form>(
  row: Row,
  toForm: (row: Row) => Form,
) {
  const [base, setBase] = useState(row);
  const [form, setForm] = useState(() => toForm(row));
  const saved = toForm(base);
  return {
    form,
    /** What the draft started from. */
    saved,
    set: (change: Partial<Form> | ((current: Form) => Form)) =>
      setForm((current) =>
        typeof change === "function"
          ? change(current)
          : { ...current, ...change },
      ),
    dirty: JSON.stringify(form) !== JSON.stringify(saved),
    version: base.version,
    /** Someone else's version has arrived for `load` to show. */
    hasNewer: row.version !== base.version,
    reset: () => setForm(saved),
    load: () => {
      setBase(row);
      setForm(toForm(row));
    },
  };
}

/** Fields, the last refusal and Save. `onSubmit` calls `done` once saved. */
export function RecordForm({
  dirty,
  discard,
  command,
  onSubmit,
  latest,
  submitLabel,
  cancelLabel,
  savable = dirty,
  missing,
  locked = false,
  secondary,
  onCancel,
  finish,
  children,
}: {
  readonly dirty: boolean;
  readonly discard: () => void;
  readonly command: CustomerCommand;
  readonly onSubmit: (done: () => void) => void;
  /** The record's draft, to load what someone else saved meanwhile. */
  readonly latest?: {
    readonly hasNewer: boolean;
    /** `leave` closes the form, for a record that takes no change any more. */
    readonly load: (leave: () => void) => void;
  };
  readonly submitLabel?: string;
  /** For a panel where "Cancel" could be read as undoing the record. */
  readonly cancelLabel?: string;
  /** Says what Save still waits for. */
  readonly missing?: string | undefined;
  /** False keeps Save off; a new record can be saved only once filled in. */
  readonly savable?: boolean;
  /** AI is filling the fields: nothing is typed or saved until it is done. */
  readonly locked?: boolean;
  /** Remove, at the start of the footer; not offered over unsaved edits. */
  readonly secondary?: ReactNode;
  /** For a form that is a step inside its sheet: Cancel goes back instead. */
  readonly onCancel?: () => void;
  /** Leaves that step, then runs `close`, once saved. */
  readonly finish?: (close: () => void) => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("CustomerProfile");
  const { completion, control, pending, setPending } = useRecordSheet();
  const { busy, failure } = command;
  useLayoutEffect(() => {
    setPending(busy);
    return () => setPending(false);
  }, [busy, setPending]);
  const guard = useNavigationDraft({ dirty, pending: busy, discard });
  const done = useFinishSaved(guard, busy || pending, () => {
    const close = () =>
      completion.current?.complete(() => control.onOpenChange(false));
    if (finish) finish(close);
    else close();
  });
  const conflict =
    latest &&
    (failure?.code === "VERSION_CONFLICT" || failure?.code === "PROBLEM_DONE");
  // Nothing typed yet, but what is shown is no longer what is saved.
  const outdated = !failure && !busy && !dirty && latest?.hasNewer;
  const loadLatest = latest ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      // The refusal can arrive before the version it is about.
      disabled={!latest.hasNewer}
      onClick={() => {
        command.clear();
        latest.load(done);
      }}
    >
      {t(dirty ? "loadLatest" : "showLatest")}
    </Button>
  ) : null;
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        // A form inside this one (a paste box) submits on its own.
        event.stopPropagation();
        if (busy || locked || !savable) return;
        onSubmit(done);
      }}
    >
      <fieldset
        disabled={busy || locked}
        className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4"
      >
        {children}
      </fieldset>
      <div className="shrink-0 space-y-3 border-t border-border p-4">
        {failure ? (
          <Notice
            tone={conflict ? "warning" : "danger"}
            role="alert"
            title={failure.message}
            {...(conflict
              ? { body: t("conflictBody"), action: loadLatest }
              : {})}
          />
        ) : outdated ? (
          <Notice
            tone="warning"
            title={t("errors.VERSION_CONFLICT")}
            action={loadLatest}
          />
        ) : null}
        {missing ? <p className="text-xs text-muted">{missing}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {secondary && !dirty ? (
            <div className="mr-auto">{secondary}</div>
          ) : null}
          {onCancel ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onCancel}
            >
              {cancelLabel ?? t("cancel")}
            </Button>
          ) : (
            <SheetClose asChild>
              <Button type="button" variant="outline" disabled={busy}>
                {cancelLabel ?? t("cancel")}
              </Button>
            </SheetClose>
          )}
          <Button
            type="submit"
            pending={busy}
            pendingLabel={t("saving")}
            disabled={!savable || locked}
          >
            {submitLabel ?? t("save")}
          </Button>
        </div>
      </div>
    </form>
  );
}

interface RemovalProps {
  readonly scope: string;
  readonly label: string;
  readonly title: string;
  readonly body?: string;
  readonly content: unknown;
  readonly remove: (requestId: string) => Promise<unknown>;
}

/** Asks before a record is removed. Inside its sheet it closes the sheet too. */
export function ConfirmRecordRemoval({
  scope,
  label,
  title,
  body,
  remove,
  content,
  control,
}: RecordSheetProps<RemovalProps>) {
  const t = useTranslations("CustomerProfile");
  const sheet = useContext(SheetContext);
  const command = useCustomerCommand(`${scope}:remove`);
  const completion = useRef<DialogCompletionHandle | null>(null);
  return (
    <ConfirmDialog
      open={control.open}
      onOpenChange={(next) => {
        // A refusal is about the last try, not the next one.
        if (!next) command.clear();
        control.onOpenChange(next);
      }}
      backRevocationEpoch={control.revocationEpoch}
      completionRef={completion}
      title={title}
      {...(body ? { description: body } : {})}
      error={command.failure?.message}
      cancelLabel={t("cancel")}
      confirmLabel={label}
      pendingLabel={t("removing")}
      tone="destructive"
      pending={command.busy}
      onConfirm={() =>
        command.run(content, remove, () =>
          command.complete(() =>
            completion.current?.complete(() => {
              control.revoke();
              sheet?.completion.current?.complete(sheet.control.revoke);
            }),
          ),
        )
      }
    />
  );
}

/** A Remove button with its question; `blocked` says why it can't be removed. */
export function RemoveRecord({
  blocked,
  ...props
}: RemovalProps & { readonly blocked?: string | undefined }) {
  const { control, edit } = useRecordEditor();
  return (
    <>
      {blocked ? (
        <p className="text-xs text-muted">{blocked}</p>
      ) : (
        <Button
          type="button"
          variant="ghost"
          className="text-danger"
          onClick={() => edit(null)}
        >
          {props.label}
        </Button>
      )}
      <ConfirmRecordRemoval {...props} control={control} />
    </>
  );
}
