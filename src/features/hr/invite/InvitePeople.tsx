"use client";

import { CircleCheck, Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";

import { invitationEmail } from "../../../../convex/model/hr/invitation";
import { HrQueryState, useHrError } from "../HrShared";
import { PersonDialog, type DialogForm } from "../person/PersonDialog";
import {
  canBeSent,
  useInvitationRequest,
  useInvited,
  useMayInvite,
} from "./invitations";

/** Invite the ticked people: one email each, and who has none is left out. */
export function InvitePeople({
  employeeIds,
}: {
  readonly employeeIds: readonly string[];
}) {
  const t = useTranslations("Hr.invite");
  const may = useMayInvite();
  const [open, setOpen] = useState(false);
  if (!may) return null;
  return (
    <>
      <IconButton
        label={t("invite")}
        disabled={employeeIds.length === 0}
        onClick={() => setOpen(true)}
      >
        <Mail aria-hidden="true" />
      </IconButton>
      <PersonDialog
        open={open}
        title={t("invite")}
        description={t("aboutMany")}
        onOpenChange={setOpen}
      >
        {(form) => <InviteList employeeIds={employeeIds} {...form} />}
      </PersonDialog>
    </>
  );
}

function InviteList({
  employeeIds,
  onPending,
}: DialogForm & { readonly employeeIds: readonly string[] }) {
  const t = useTranslations("Hr.invite");
  const form = useTranslations("Hr.form");
  const profile = useTranslations("Hr.employeeProfile");
  const message = useHrError();
  const id = useId();
  const { outcome, people = [] } = useInvited(employeeIds);
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [sending, setSending] = useState<string | null>(null);
  const { send } = useInvitationRequest();
  const busy = sending !== null;
  useLayoutEffect(() => {
    onPending(busy);
    return () => onPending(false);
  }, [onPending, busy]);

  const open = people.filter(canBeSent);
  const out = people.filter(
    ({ state }) => state === "SENT" || state === "SENDING",
  );
  const rest = people.length - open.length - out.length;
  const emailOf = (person: (typeof people)[number]) =>
    (typed[person.id] ?? person.email ?? "").trim();
  const filled = open.filter((person) => emailOf(person) !== "");
  useDraftGuard(
    open.some((person) => (typed[person.id] ?? "").trim() !== ""),
    () => setTyped({}),
    busy,
  );

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = Object.fromEntries(
      filled
        .filter((person) => invitationEmail(emailOf(person)) === null)
        .map(({ id: person }) => [person, "INVITE_EMAIL_INVALID"]),
    );
    setProblems(wrong);
    if (Object.keys(wrong).length > 0) return;
    // One after the other: each answer shows on its own line.
    for (const person of filled) {
      setSending(person.id);
      const result = await send(person, emailOf(person));
      if (!result.ok) {
        setProblems((now) => ({ ...now, [person.id]: result.code }));
        // The same answer waits for everybody after them.
        if (
          [
            "INVITE_LIMIT",
            "INVITE_TOO_MANY",
            "INVITE_UNSURE",
            "DENIED",
          ].includes(result.code)
        )
          break;
      }
    }
    setSending(null);
  };
  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="grid gap-4"
    >
      <HrQueryState outcome={outcome}>
        {() => (
          <ul className="divide-y divide-border">
            {[...open, ...out].map((person) => {
              const problem = problems[person.id] ?? person.problem;
              const waiting = canBeSent(person);
              return (
                <li
                  key={person.id}
                  className="grid gap-x-3 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center"
                >
                  <label
                    htmlFor={`${id}-${person.id}`}
                    className="min-w-0 text-sm font-medium text-text"
                  >
                    {person.displayName}
                    <span className="ml-1.5 text-xs font-normal text-muted">
                      {person.code}
                    </span>
                  </label>
                  {waiting ? (
                    <div className="flex items-center gap-2">
                      <Input
                        id={`${id}-${person.id}`}
                        type="email"
                        inputMode="email"
                        autoComplete="off"
                        maxLength={254}
                        placeholder={t("email")}
                        disabled={busy}
                        aria-invalid={problem !== undefined}
                        aria-describedby={
                          problem === undefined
                            ? undefined
                            : `${id}-${person.id}-problem`
                        }
                        value={typed[person.id] ?? person.email ?? ""}
                        onChange={(event) => {
                          const { value } = event.target;
                          setTyped((now) => ({ ...now, [person.id]: value }));
                        }}
                      />
                      {sending === person.id ? <Spinner /> : null}
                    </div>
                  ) : (
                    <p
                      id={`${id}-${person.id}`}
                      className="flex min-h-9 min-w-0 items-center gap-2 text-sm text-muted"
                    >
                      <CircleCheck
                        aria-hidden="true"
                        className="size-4 shrink-0 text-success"
                      />
                      <span className="min-w-0 wrap-anywhere">
                        {t("sent")} · {person.email}
                      </span>
                    </p>
                  )}
                  {waiting && problem !== undefined ? (
                    <p
                      id={`${id}-${person.id}-problem`}
                      role="alert"
                      className="text-xs leading-5 text-danger sm:col-start-2"
                    >
                      {message(problem)}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </HrQueryState>
      {rest > 0 ? (
        <p className="text-xs text-muted">{t("leftOut", { count: rest })}</p>
      ) : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={busy}>
            {profile("close")}
          </Button>
        </DialogClose>
        {open.length === 0 ? null : (
          <Button type="submit" disabled={busy || filled.length === 0}>
            {busy
              ? form("submitting")
              : t("sendMany", { count: filled.length })}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
