"use client";

import { Link2, Mail, MailX, RotateCw, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { formatBusinessDate } from "../format";
import { HrInlineError, useHrError, WriteFeedback } from "../HrShared";
import { PersonDialog } from "../person/PersonDialog";
import { useHrWrite } from "../useHrWrite";
import { InviteForm } from "./InviteForm";
import { useInvitationRequest, useInvited, type Invited } from "./invitations";

/** Invite somebody without an account, or how their invitation stands. */
export function InviteToApp({
  employeeId,
  children,
}: {
  readonly employeeId: string;
  /** What to say while nobody has invited them. */
  readonly children: ReactNode;
}) {
  const t = useTranslations("Hr.invite");
  const { people, loading } = useInvited([employeeId]);
  const person = people?.[0];
  const [open, setOpen] = useState(false);
  if (loading) return null;
  if (
    person === undefined ||
    person.state === "ACCOUNT" ||
    person.state === "LEFT"
  )
    return <>{children}</>;
  return (
    <div data-testid="hr-invite">
      {person.state === "NONE" ? (
        <Button type="button" onClick={() => setOpen(true)}>
          <Mail aria-hidden="true" />
          {t("invite")}
        </Button>
      ) : person.state === "UNLINKED" ? (
        <LinkNow person={person} />
      ) : (
        <Invitation person={person} onSend={() => setOpen(true)} />
      )}
      {person.state === "NONE" ? children : null}
      <PersonDialog
        open={open}
        title={t("title", { name: person.displayName })}
        description={t("about")}
        onOpenChange={setOpen}
      >
        {(form) => <InviteForm person={person} {...form} />}
      </PersonDialog>
    </div>
  );
}

const TITLES = {
  SENDING: "sending",
  SENT: "sent",
  EXPIRED: "expired",
  FAILED: "failed",
} as const;

function Invitation({
  person,
  onSend,
}: {
  readonly person: Invited;
  readonly onSend: () => void;
}) {
  const t = useTranslations("Hr.invite");
  const message = useHrError();
  const locale = useLocale();
  const { pending, refused, takeBack } = useInvitationRequest();
  const { state, email, until, invitationId, problem } = person;
  const out = state === "SENT" || state === "SENDING";
  const Icon = out ? Mail : MailX;
  return (
    <>
      <div className="flex min-h-11 items-center gap-3 py-1.5">
        <Icon aria-hidden="true" className="size-[18px] shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-6 font-medium text-text">
            {t(TITLES[state as keyof typeof TITLES])}
          </p>
          <p className="text-xs leading-5 wrap-anywhere text-muted">{email}</p>
          {state === "SENT" && until !== undefined ? (
            <p className="text-xs leading-5 text-muted">
              {t("until", {
                date: formatBusinessDate(until, locale, { short: true }),
              })}
            </p>
          ) : null}
          {state === "FAILED" && problem !== undefined ? (
            <p className="text-xs leading-5 text-danger">{message(problem)}</p>
          ) : null}
        </div>
        <IconButton label={t("again")} disabled={pending} onClick={onSend}>
          <RotateCw aria-hidden="true" />
        </IconButton>
        {out && invitationId !== undefined ? (
          <IconButton
            label={t("takeBack")}
            pending={pending}
            onClick={() => void takeBack(invitationId)}
          >
            <Undo2 aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {refused === undefined ? null : <HrInlineError code={refused.code} />}
    </>
  );
}

/** They came in, and something stood in the way of linking them. */
function LinkNow({ person }: { readonly person: Invited }) {
  const t = useTranslations("Hr.invite");
  const message = useHrError();
  const link = useMutation(hrRefs.linkInvited);
  const write = useHrWrite(`invite-link:${person.invitationId}`);
  return (
    <>
      <Notice
        tone="warning"
        title={t("unlinked")}
        body={message(person.problem)}
        action={
          <Button
            type="button"
            size="sm"
            disabled={write.locked}
            onClick={() =>
              void write.submit((requestId) =>
                link({ requestId, invitationId: person.invitationId ?? "" }),
              )
            }
          >
            <Link2 aria-hidden="true" />
            {t("link")}
          </Button>
        }
      />
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
    </>
  );
}
