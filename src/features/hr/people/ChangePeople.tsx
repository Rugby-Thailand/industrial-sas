"use client";

import { ListPlus, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { ChangeList } from "@/components/ui/ChangeList";
import { IconButton } from "@/components/ui/IconButton";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";

import { MemberPickerField } from "../employeeForm/MemberPickerField";
import { orgItems, type MasterRow } from "../HrOrgShared";
import {
  FormActions,
  PersonDialog,
  useDialogForm,
  type DialogForm,
} from "../person/PersonDialog";
import { InvitePeople } from "../invite/InvitePeople";
import type { HrWriteState } from "../useHrWrite";
import type { EmployeeRow } from "./types";
import { MOST_SELECTED, type PeopleSelection } from "./usePeopleSelection";

const FIELDS = ["department", "position", "level", "supervisor"] as const;
type Field = (typeof FIELDS)[number];
const ID_OF = {
  department: "departmentId",
  position: "positionId",
  level: "levelId",
  supervisor: "supervisorUserId",
} as const;
const NAME_OF = {
  department: "departmentName",
  position: "positionName",
  level: "levelName",
  supervisor: "supervisorName",
} as const;

/** How many are ticked, and what to do with them. */
export function ChangePeople({
  selection,
  page,
}: {
  readonly selection: PeopleSelection;
  /** The people on screen, as they are now. */
  readonly page: readonly EmployeeRow[];
}) {
  const t = useTranslations("Hr.peopleFile");
  const [open, setOpen] = useState(false);
  const saved = useRef<number | null>(null);
  const count = selection.chosen.size;
  const now = new Map(page.map((person) => [person.id, person]));
  const people = [...selection.chosen.values()].map(
    (person) => now.get(person.id) ?? person,
  );
  return (
    <div className="flex min-h-control flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-selected px-2 py-1">
      <p role="status" className="mr-auto text-sm font-semibold tabular-nums">
        {t("selected", { count })}
        {count >= MOST_SELECTED ? (
          <span className="block text-xs font-normal text-muted">
            {t("selectMost", { most: MOST_SELECTED })}
          </span>
        ) : null}
      </p>
      <IconButton
        label={t("selectPage")}
        disabled={
          count >= MOST_SELECTED ||
          page.every((person) => selection.chosen.has(person.id))
        }
        onClick={() => selection.add(page)}
      >
        <ListPlus aria-hidden="true" />
      </IconButton>
      <InvitePeople employeeIds={[...selection.chosen.keys()]} />
      <Button
        type="button"
        size="sm"
        disabled={count === 0}
        onClick={() => setOpen(true)}
      >
        <Pencil aria-hidden="true" />
        {t("change")}
      </Button>
      <PersonDialog
        open={open}
        title={t("bulk.title", { count })}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next && saved.current !== null) selection.finish(saved.current);
        }}
      >
        {({ onPending, onSaved }) => (
          <ChangeForm
            people={people}
            onPending={onPending}
            onSaved={onSaved}
            onCount={(changed) => {
              saved.current = changed;
            }}
          />
        )}
      </PersonDialog>
    </div>
  );
}

function ChangeForm({
  people,
  onPending,
  onSaved,
  onCount,
}: DialogForm & {
  readonly people: readonly EmployeeRow[];
  readonly onCount: (changed: number) => void;
}) {
  const t = useTranslations("Hr.peopleFile.bulk");
  const words = useTranslations("Hr.employees");
  const id = useId();
  const save = useMutation(hrRefs.changePeople);
  const { write, draft, setDraft, guard } = useDialogForm(
    "people-change",
    { field: "department" as Field, value: "", name: "" },
    onPending,
    0,
  );
  const { field, value } = draft;
  const options = {
    department: orgItems<MasterRow>(useQuery(hrRefs.departmentOptions, {})),
    position: orgItems<MasterRow>(useQuery(hrRefs.positionOptions, {})),
    level: orgItems<MasterRow>(useQuery(hrRefs.levelOptions, {})),
  };
  const choices = field === "supervisor" ? undefined : options[field];
  const moved = people.filter((person) => person[ID_OF[field]] !== value);
  const same = people.length - moved.length;
  // One line for each value they have now, however many people have it.
  const before = new Map<string, number>();
  for (const person of moved) {
    const name = person[NAME_OF[field]] ?? t("empty");
    before.set(name, (before.get(name) ?? 0) + 1);
  }
  const { state } = write;
  const about =
    state.kind === "REFUSED" && state.reason !== undefined
      ? people.find(({ code }) => code === state.reason)
      : undefined;
  const finish = (result: HrWriteState<unknown>) => {
    if (result.kind === "SAVED") {
      // The server's number: after a lost answer the list is new already.
      onCount((result.value as { updated?: number }).updated ?? 0);
      guard.settle(onSaved, { foregroundOnly: true });
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (value === "" || moved.length === 0) return;
    void write
      .submit((requestId) =>
        save({
          requestId,
          employees: moved.map((person) => ({
            id: person.id as never,
            expectedVersion: person.version,
          })),
          action: { kind: "ASSIGN", [ID_OF[field]]: value as never },
        }),
      )
      .then(finish);
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-4 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-2">
          <Label htmlFor={`${id}-field`}>{t("field")}</Label>
          <SelectControl
            id={`${id}-field`}
            value={field}
            onValueChange={(next) =>
              setDraft({ field: next as Field, value: "", name: "" })
            }
            options={FIELDS.map((name) => ({
              value: name,
              label: words(name),
            }))}
            placeholder={t("pick")}
            emptyLabel={t("pick")}
          />
        </div>
        {field === "supervisor" ? (
          <MemberPickerField
            id={`${id}-value`}
            surface="people-change:supervisor"
            label={t("to")}
            value={value}
            known={undefined}
            onChange={(next, name = "") =>
              setDraft((now) => ({ ...now, value: next, name }))
            }
            error={undefined}
            none={t("pick")}
            option={(member) => ({
              value: member.userId,
              label: member.displayName,
            })}
          />
        ) : (
          <div className="grid min-w-0 content-start gap-2">
            <Label htmlFor={`${id}-value`}>{t("to")}</Label>
            <SelectControl
              id={`${id}-value`}
              value={value}
              onValueChange={(next) =>
                setDraft((now) => ({
                  ...now,
                  value: next,
                  name: choices?.find((row) => row.id === next)?.name ?? "",
                }))
              }
              options={(choices ?? [])
                .filter((row) => row.status === "ACTIVE")
                .map((row) => ({ value: row.id, label: row.name }))}
              placeholder={t("pick")}
              emptyLabel={words("noOptions")}
              pending={choices === undefined}
            />
          </div>
        )}
      </fieldset>
      {value === "" ? null : (
        <div className="grid gap-2">
          <ChangeList
            label={t("effect")}
            beforeLabel={t("before")}
            afterLabel={t("after")}
            changes={[...before].map(([name, count]) => ({
              id: name,
              before: t("count", { name, count }),
              after: draft.name,
            }))}
          />
          {same > 0 ? (
            <p className="text-xs text-muted">{t("same", { count: same })}</p>
          ) : null}
        </div>
      )}
      {about === undefined ? null : (
        <p className="text-sm text-danger">
          {t("who", { name: about.displayName })}
        </p>
      )}
      <FormActions
        locked={write.locked || value === "" || moved.length === 0}
        pending={write.pending}
        state={state}
        onRetry={() => void write.retry().then(finish)}
        submitLabel={t("save")}
      />
    </form>
  );
}
