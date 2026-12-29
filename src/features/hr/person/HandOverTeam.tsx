"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { MemberPickerField } from "../employeeForm/MemberPickerField";
import type { LeavingEffects } from "./leavingData";
import {
  FormActions,
  PersonDialog,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import type { PersonRecord } from "./personData";

/** Give everybody this person leads a new team lead at once. */
export function HandOverTeam({
  person,
  team,
}: {
  readonly person: PersonRecord;
  readonly team: LeavingEffects["team"];
}) {
  const t = useTranslations("Hr.leaving");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        {t("handOver")}
      </Button>
      <PersonDialog
        open={open}
        title={t("newLead")}
        description={t("newLeadHint")}
        onOpenChange={setOpen}
      >
        {(form) => <HandOverForm person={person} team={team} {...form} />}
      </PersonDialog>
    </>
  );
}

function HandOverForm({
  person,
  team,
  onPending,
  onSaved,
}: DialogForm & {
  readonly person: PersonRecord;
  readonly team: LeavingEffects["team"];
}) {
  const t = useTranslations("Hr.leaving");
  const words = useTranslations("Hr.employees");
  const id = useId();
  const save = useMutation(hrRefs.changePeople);
  const [people] = useState(team.people);
  const { write, draft, setDraft, guard } = useDialogForm(
    `people-change:team:${person.id}`,
    { lead: "" },
    onPending,
    0,
  );
  // Somebody of the team may take over; nobody leads themselves.
  const moved = people.filter(({ userId }) => userId !== draft.lead);
  const settle = ({ kind }: { readonly kind: string }) => {
    if (kind === "SAVED") guard.settle(onSaved, { foregroundOnly: true });
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.lead === "" || moved.length === 0) return;
    void write
      .submit((requestId) =>
        save({
          requestId,
          employees: moved.map(({ id: employee, version }) => ({
            id: employee as never,
            expectedVersion: version,
          })),
          action: { kind: "ASSIGN", supervisorUserId: draft.lead as never },
        }),
      )
      .then(settle);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-4">
        <MemberPickerField
          id={`${id}-lead`}
          surface="leaving:lead"
          label={words("supervisor")}
          value={draft.lead}
          known={undefined}
          onChange={(lead) => setDraft({ lead })}
          error={undefined}
          none={t("pick")}
          option={(member) =>
            member.userId === person.linkedUserId
              ? null
              : { value: member.userId, label: member.displayName }
          }
        />
        <p className="text-sm leading-6 text-muted">
          {moved.map(({ name }) => name).join(", ")}
        </p>
      </fieldset>
      <FormActions
        locked={write.locked || draft.lead === "" || moved.length === 0}
        pending={write.pending}
        state={write.state}
        onRetry={() => void write.retry().then(settle)}
      />
    </form>
  );
}
