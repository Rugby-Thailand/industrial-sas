"use client";

import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";

import { invitationEmail } from "../../../../convex/model/hr/invitation";
import { HrInlineError, useHrError } from "../HrShared";
import {
  FormActions,
  TextField,
  type DialogForm,
} from "../person/PersonDialog";
import { useInvitationRequest, type Invited } from "./invitations";

/** One email address; the invitation goes there. */
export function InviteForm({
  person,
  onPending,
  onSaved,
}: DialogForm & { readonly person: Invited }) {
  const t = useTranslations("Hr.invite");
  const message = useHrError();
  const id = useId();
  // The one they opened, whatever arrives meanwhile.
  const [subject] = useState(person);
  const before = subject.email ?? "";
  const [email, setEmail] = useState(before);
  const [invalid, setInvalid] = useState(false);
  const { pending, refused, send } = useInvitationRequest();
  useLayoutEffect(() => {
    onPending(pending);
    return () => onPending(false);
  }, [onPending, pending]);
  const guard = useDraftGuard(
    email !== before,
    () => setEmail(before),
    pending,
  );
  const wrong = invalid
    ? "INVITE_EMAIL_INVALID"
    : refused?.field === "email" || refused?.code === "INVITE_EMAIL_INVALID"
      ? refused.code
      : undefined;
  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const bad = invitationEmail(email) === null;
    setInvalid(bad);
    if (bad) return;
    // The live list says how it stands now, whichever row was opened.
    const result = await send(person, email);
    if (result.ok) guard.settle(onSaved, { foregroundOnly: true });
  };
  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="grid gap-5"
    >
      <fieldset disabled={pending}>
        <TextField
          id={id}
          name="email"
          type="email"
          inputMode="email"
          label={t("email")}
          value={email}
          required
          autoFocus
          maxLength={254}
          error={wrong === undefined ? undefined : message(wrong)}
          onChange={(next) => {
            setInvalid(false);
            setEmail(next);
          }}
        />
      </fieldset>
      {refused === undefined || wrong !== undefined ? null : (
        <HrInlineError code={refused.code} />
      )}
      <FormActions
        locked={pending}
        pending={pending}
        state={{ kind: "IDLE" }}
        onRetry={() => undefined}
        submitLabel={t("send")}
      />
    </form>
  );
}
