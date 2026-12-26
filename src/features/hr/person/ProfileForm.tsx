"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ComponentProps, type FormEvent } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { useRefusalFields } from "../HrOrgShared";
import type { HrWriteState } from "../useHrWrite";
import { KeptField, ReplacedField } from "./KeptField";
import {
  FormActions,
  TextField,
  useDialogForm,
  type DialogForm,
} from "./PersonDialog";
import {
  changedOnly,
  CONTACT,
  EMERGENCY,
  PERSONAL,
  startOf,
  type ProfileAnswer,
  type ProfileKey,
} from "./privateFields";

/** Personal details, or how to reach the person and who to call. */
export function ProfileForm({
  section,
  employeeId,
  opened,
  onPending,
  onSaved,
}: DialogForm & {
  readonly section: "personal" | "contact";
  readonly employeeId: string;
  readonly opened: ProfileAnswer;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const id = useId();
  const refusal = useRefusalFields();
  const save = useMutation(hrRefs.saveEmployeeProfile);
  const access = useHrAccess();
  const keys: readonly ProfileKey[] =
    section === "personal" ? PERSONAL : [...CONTACT, ...EMERGENCY];
  const [start] = useState(opened);
  const { write, baseline, draft, setDraft, errors, setErrors, guard } =
    useDialogForm(
      `employee-profile:${employeeId}:${section}`,
      startOf(keys, start.profile, start.masked),
      onPending,
      start.version,
    );
  const set = (key: ProfileKey, value: string | null) =>
    setDraft((current) => ({ ...current, [key]: value }));
  // Serialize buffer removal before the Dialog leaves its history entry.
  const close = () => guard.settle(onSaved, { foregroundOnly: true });
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    if (result.kind === "SAVED") close();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    // Only what changed is sent; the server keeps the rest, also the values
    // that were never shown here.
    const changes = changedOnly(keys, baseline, draft);
    if (Object.keys(changes).length === 0) {
      close();
      return;
    }
    void write
      .submit((requestId) =>
        save({
          requestId,
          employeeId: employeeId as never,
          expectedVersion: start.version,
          ...(changes as Record<string, never>),
        }),
      )
      .then(finish);
  };
  const labelOf = (key: ProfileKey) => t(`field.${key}`);
  /** A stored value nobody was shown keeps its dots until it is replaced. */
  const kept = (
    key: ProfileKey,
    input: (value: string, replacing: boolean) => React.ReactNode,
  ) => {
    const value = draft[key];
    if (value === null)
      return (
        <KeptField
          key={key}
          label={labelOf(key)}
          dots={start.profile[key] ?? ""}
          error={errors[key]}
          onChange={() => set(key, "")}
        />
      );
    if (baseline[key] !== null) return input(value, false);
    return (
      <ReplacedField
        key={key}
        label={labelOf(key)}
        onKeep={() => set(key, null)}
      >
        {input(value, true)}
      </ReplacedField>
    );
  };
  const field = (
    key: ProfileKey,
    extra: Partial<ComponentProps<typeof TextField>> = {},
  ) =>
    kept(key, (value, replacing) => (
      <TextField
        key={key}
        id={id}
        name={key}
        label={labelOf(key)}
        value={value}
        error={errors[key]}
        autoFocus={replacing}
        onChange={(next) => set(key, next)}
        {...extra}
        {...(replacing ? { hint: t("replaceHint") } : {})}
      />
    ));
  const choice = (key: "gender" | "maritalStatus", values: readonly string[]) =>
    kept(key, (value) => (
      <div key={key} className="grid min-w-0 content-start">
        <Label htmlFor={`${id}-${key}`} className="mb-label text-xs">
          {labelOf(key)}
        </Label>
        <SelectControl
          id={`${id}-${key}`}
          value={value}
          onValueChange={(next) => set(key, next)}
          placeholder={t("notSet")}
          emptyLabel={t("notSet")}
          options={[
            { value: "", label: t("notSet") },
            ...values.map((one) => ({
              value: one,
              label: t(`${key}Value.${one}`),
            })),
          ]}
        />
      </div>
    ));
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-5">
        {section === "personal" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {field("title")}
            {field("nickname")}
            {field("firstName")}
            {field("lastName")}
            {field("firstNameEn")}
            {field("lastNameEn")}
            {choice("gender", ["MALE", "FEMALE", "OTHER"])}
            {field("birthDate", { type: "date", max: access.today ?? "" })}
            {field("nationalId", {
              inputMode: "numeric",
              hint: t("nationalIdHint"),
            })}
            {field("nationality")}
            {field("religion")}
            {choice("maritalStatus", [
              "SINGLE",
              "MARRIED",
              "DIVORCED",
              "WIDOWED",
            ])}
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("phone", { type: "tel", inputMode: "tel" })}
              {field("email", { type: "email", inputMode: "email" })}
              {field("lineId")}
              {field("province")}
              <div className="sm:col-span-2">{field("address")}</div>
              {field("postalCode", { inputMode: "numeric" })}
            </div>
            <fieldset className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
              <legend className="sr-only">{t("emergency")}</legend>
              <p
                aria-hidden="true"
                className="text-sm font-semibold text-text sm:col-span-2"
              >
                {t("emergency")}
              </p>
              {field("emergencyName")}
              {field("emergencyRelationship")}
              {field("emergencyPhone", {
                type: "tel",
                inputMode: "tel",
                hint: t("emergencyHint"),
              })}
            </fieldset>
          </>
        )}
      </fieldset>
      <FormActions
        locked={write.locked}
        pending={write.pending}
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
    </form>
  );
}
