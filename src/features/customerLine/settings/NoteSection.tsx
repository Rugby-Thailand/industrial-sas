"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { ErrorNotice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { Textarea } from "@/components/ui/textarea";
import { useMutation } from "@/lib/convex/react";
import { CHAT_LIMITS } from "../../../../convex/model/customerLine/chats";
import { lineWrites, type Account } from "../lineApi";
import { useChatCommand } from "../useChatCommand";

/** What every new chat is told once. The app's own words are there already. */
export function NoteSection({ account }: { readonly account: Account }) {
  const t = useTranslations("CustomerLine");
  const id = useId();
  const setNote = useMutation(lineWrites.setNote);
  const command = useChatCommand("note");
  const saved = account.note ?? account.defaultNote;
  // Undefined: nobody is changing them.
  const [draft, setDraft] = useState<string>();
  const [done, setDone] = useState(false);
  const words = draft ?? saved;
  const dirty = draft !== undefined && draft.trim() !== saved;
  useNavigationDraft({
    dirty,
    pending: command.busy,
    discard: () => setDraft(undefined),
  });
  const standard = words.trim() === account.defaultNote;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    setDone(false);
    void command.run(
      () =>
        setNote({
          connectionId: account._id,
          // Empty: the app's words, also when those change one day.
          note: standard ? "" : words.trim(),
        }),
      () => {
        setDraft(undefined);
        setDone(true);
      },
    );
  }
  const change = (next: string) => {
    setDraft(next);
    setDone(false);
    command.clearError();
  };
  return (
    <SectionCard title={t("settings.note.title")}>
      <form onSubmit={submit} className="grid gap-3">
        <FormField
          id={id}
          label={t("settings.note.label")}
          hint={t("settings.note.hint")}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={5}
              maxLength={CHAT_LIMITS.note}
              value={words}
              disabled={command.busy}
              onChange={(event) => change(event.target.value)}
            />
          )}
        </FormField>
        <ErrorNotice message={command.error || null} />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="outline"
            disabled={!dirty}
            pending={command.busy}
            pendingLabel={t("saving")}
          >
            {t("save")}
          </Button>
          {standard ? null : (
            <Button
              variant="ghost"
              disabled={command.busy}
              onClick={() => change(account.defaultNote)}
            >
              {t("settings.note.standard")}
            </Button>
          )}
          <span role="status" className="text-sm text-muted">
            {done ? t("settings.saved") : ""}
          </span>
        </div>
      </form>
    </SectionCard>
  );
}
