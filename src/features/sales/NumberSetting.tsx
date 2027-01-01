"use client";

import { useState, type ReactNode } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { LOW, LOW_FIELD } from "./parts";
import { useSavedDraft } from "./useSavedDraft";

export interface SettingWords {
  /** The setting as one sentence with its number. */
  readonly now: string;
  readonly change: string;
  readonly title: string;
  readonly body: string;
  readonly field: string;
  readonly invalid: string;
  readonly notSaved: string;
  readonly cancel: string;
  readonly save: string;
  readonly saving: string;
}
type Written =
  | {
      readonly ok: true;
      readonly value:
        | { readonly written: true }
        | {
            readonly written: false;
            readonly error: { readonly code: string };
          };
    }
  | { readonly ok: false };

/**
 * One number of the sales settings: a quiet line, and a dialog that changes it.
 * All settings are one row with one version, so a save names what it saw.
 */
export function NumberSetting(props: {
  readonly scope: string;
  readonly words: SettingWords;
  /** What else counts now, under the sentence. */
  readonly note?: string | undefined;
  /** Whether saving the number as it is means something. */
  readonly maySaveSame?: boolean;
  /** Words for "somebody saved a setting since you looked". */
  readonly conflict?: string;
  /** The number as it is typed. */
  readonly value: string;
  readonly version: number;
  /** `null`: this text cannot be saved. */
  readonly parse: (text: string) => number | null;
  readonly save: (
    value: number,
    version: number,
    requestId: string,
  ) => Promise<Written>;
  readonly testId?: string;
}) {
  const { words, note, testId } = props;
  const [open, setOpen] = useState(false);
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm"
      data-testid={testId}
    >
      <div className="min-w-0 flex-1">
        <p>{words.now}</p>
        {note ? <p className="text-xs text-muted">{note}</p> : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        className={LOW}
        onClick={() => setOpen(true)}
      >
        {words.change}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm" closeLabel={words.cancel}>
          <Form {...props} onSaved={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Form({
  scope,
  words,
  conflict,
  maySaveSame = false,
  value,
  version,
  parse,
  save,
  onSaved,
}: Parameters<typeof NumberSetting>[0] & {
  readonly onSaved: () => void;
}): ReactNode {
  const send = useUnansweredCommand<string>();
  const draft = useSavedDraft(value, version);
  const [refusal, setRefusal] = useState<string>();
  const [conflicted, setConflicted] = useState(false);
  const [conflictAt, setConflictAt] = useState<number>();
  if (conflictAt !== undefined && version > conflictAt) {
    setConflictAt(undefined);
    draft.keepMine();
  }
  const operation = useAsyncOperation({
    scope,
    describeError: () => words.notSaved,
    navigation: "write",
  });
  const text = draft.value;
  const read = parse(text);
  const navDraft = useNavigationDraft({
    dirty: draft.dirty,
    pending: operation.busy,
    discard: draft.discard,
  });
  const finish = useFinishSaved(navDraft, operation.busy, onSaved);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (read === null || operation.busy) return;
        const expectedVersion = draft.revision;
        setRefusal(undefined);
        setConflicted(false);
        setConflictAt(undefined);
        void operation.run(
          () =>
            send(
              `${read}:${expectedVersion}`,
              () => crypto.randomUUID(),
              (requestId) => save(read, expectedVersion, requestId),
            ),
          (answer) => {
            if (answer.ok && answer.value.written) finish();
            else if (
              answer.ok &&
              !answer.value.written &&
              answer.value.error.code === "VERSION_CONFLICT"
            ) {
              setConflicted(true);
              setConflictAt(expectedVersion);
              setRefusal(conflict ?? words.notSaved);
            } else setRefusal(words.notSaved);
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{words.title}</DialogTitle>
        <DialogDescription>{words.body}</DialogDescription>
      </DialogHeader>
      <FormField
        id={`${scope}-value`}
        label={words.field}
        className="my-4"
        error={read === null ? words.invalid : undefined}
      >
        {(field) => (
          <Input
            {...field}
            inputMode="decimal"
            autoComplete="off"
            className={LOW_FIELD}
            value={text}
            onChange={(event) => draft.set(event.target.value)}
          />
        )}
      </FormField>
      {conflicted && refusal ? (
        <Notice
          layout="inline"
          tone="danger"
          role="alert"
          title={refusal}
          body={words.now}
        />
      ) : (
        <ErrorNotice message={refusal ?? operation.error} />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={operation.busy}>
            {words.cancel}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={read === null || (!draft.dirty && !maySaveSame)}
          pending={operation.busy}
          pendingLabel={words.saving}
        >
          {words.save}
        </Button>
      </DialogFooter>
    </form>
  );
}
