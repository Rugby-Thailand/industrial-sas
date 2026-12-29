"use client";

import { CircleAlert, CircleCheck, Mail, RotateCw } from "lucide-react";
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
  type Invited,
} from "./invitations";

/** Answers that would be the same for whoever comes next. */
const STOPPING: ReadonlySet<string> = new Set([
  "INVITE_LIMIT",
  "INVITE_TOO_MANY",
  "INVITE_UNSURE",
  "DENIED",
]);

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

  // Whoever is being sent to keeps their field until the answer is in.
  const isOpen = (person: Invited) =>
    canBeSent(person) || sending === person.id;
  const open = people.filter(isOpen);
  const shown = people.filter(
    (person) =>
      isOpen(person) || person.state === "SENT" || person.state === "SENDING",
  );
  const rest = people.length - shown.length;
  const emailOf = (person: Invited) =>
    (typed[person.id] ?? person.email ?? "").trim();
  const filled = open.filter((person) => emailOf(person) !== "");
  useDraftGuard(
    open.some((person) => (typed[person.id] ?? "").trim() !== ""),
    () => setTyped({}),
    busy,
  );

  /** Null once it is sent, else why it is not, or may not be. */
  const sendTo = async (person: Invited, email: string) => {
    setSending(person.id);
    const result = await send(person, email);
    if (result.ok) return null;
    setProblems((now) => ({ ...now, [person.id]: result.code }));
    return result.code;
  };
  const again = async (person: Invited) => {
    setProblems(({ [person.id]: _, ...others }) => others);
    await sendTo(person, emailOf(person));
    setSending(null);
  };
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
    for (const [index, person] of filled.entries()) {
      const code = await sendTo(person, emailOf(person));
      // The same answer waits for everybody after them; HR says when to go on.
      if (code !== null && STOPPING.has(code)) {
        const after = filled.slice(index + 1);
        setProblems((now) => ({
          ...now,
          ...Object.fromEntries(
            after.map(({ id: later }) => [later, "INVITE_NOT_SENT"]),
          ),
        }));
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
            {shown.map((person) => {
              const problem = problems[person.id] ?? person.problem;
              const waiting = isOpen(person);
              const unsure = person.state === "SENDING";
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
                    <div
                      id={`${id}-${person.id}`}
                      className="flex min-h-9 min-w-0 items-center gap-2 text-sm text-muted"
                    >
                      {unsure ? (
                        <CircleAlert
                          aria-hidden="true"
                          className="size-4 shrink-0 text-warning"
                        />
                      ) : (
                        <CircleCheck
                          aria-hidden="true"
                          className="size-4 shrink-0 text-success"
                        />
                      )}
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {t(unsure ? "sending" : "sent")} · {person.email}
                      </span>
                      {unsure ? (
                        <IconButton
                          label={t("again")}
                          disabled={busy}
                          onClick={() => void again(person)}
                        >
                          <RotateCw aria-hidden="true" />
                        </IconButton>
                      ) : null}
                    </div>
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
