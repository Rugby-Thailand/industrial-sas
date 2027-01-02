"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/ui/Notice";
import { useAction } from "@/lib/convex/react";
import { lineActions } from "../lineApi";
import { useChatCommand } from "../useChatCommand";

/**
 * The two keys of the account. They live in this form only: nothing in the
 * browser keeps them, and the server never gives them back.
 */
export function KeysForm({
  again = false,
  onRefused,
  onDone,
}: {
  /** The account has keys already. */
  readonly again?: boolean;
  readonly onRefused?: () => void;
  readonly onDone?: () => void;
}) {
  const t = useTranslations("CustomerLine.settings");
  const id = useId();
  const connect = useAction(lineActions.connect);
  const command = useChatCommand("connect");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [missing, setMissing] = useState(false);
  const [done, setDone] = useState(false);
  const clear = () => {
    setSecret("");
    setToken("");
    setMissing(false);
  };
  useNavigationDraft({
    dirty: secret.trim() !== "" || token.trim() !== "",
    pending: command.busy,
    discard: clear,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (command.busy) return;
    const keys = { channelSecret: secret.trim(), accessToken: token.trim() };
    setDone(false);
    setMissing(!keys.channelSecret || !keys.accessToken);
    if (!keys.channelSecret || !keys.accessToken) return;
    const answer = await command.run(
      () => connect(keys),
      () => {
        clear();
        setDone(true);
        onDone?.();
      },
    );
    if (answer === null) onRefused?.();
  }

  const fields = [
    ["secret", secret, setSecret],
    ["token", token, setToken],
  ] as const;
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="grid gap-3"
      noValidate
    >
      <p className="text-sm text-muted">
        {t("keysHint")} {t(again ? "keysAgain" : "separate")}
      </p>
      {fields.map(([name, value, set]) => (
        <FormField
          key={name}
          id={`${id}-${name}`}
          label={t(name)}
          hint={t(`${name}Hint`)}
          required
        >
          {(props) => (
            <Input
              {...props}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={command.busy}
              onChange={(event) => {
                set(event.target.value);
                setMissing(false);
                setDone(false);
              }}
            />
          )}
        </FormField>
      ))}
      <ErrorNotice
        message={missing ? t("keysMissing") : command.error || null}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          variant={again ? "outline" : "default"}
          pending={command.busy}
          pendingLabel={t("connecting")}
        >
          {t("connect")}
        </Button>
        <span role="status" className="text-sm text-muted">
          {done ? t("connected") : ""}
        </span>
      </div>
    </form>
  );
}
