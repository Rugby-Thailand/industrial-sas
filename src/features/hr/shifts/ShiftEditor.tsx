"use client";

import { useTranslations } from "next-intl";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";

import { useDialogCompletion, useRefusalFields } from "../HrOrgShared";
import { WriteFeedback } from "../HrShared";
import { useHrWrite, type HrWriteState } from "../useHrWrite";
import { COLORS, type ShiftColor, type ShiftRow } from "./types";

/** The shift being edited, or a null id for a new one. */
export type EditTarget = { readonly id: string | null };

/** One shared Back-aware Dialog for adding and editing a shift. */
export function ShiftEditor({
  target,
  row,
  siteId,
  onOpenChange,
}: {
  readonly target: EditTarget | null;
  readonly row: ShiftRow | undefined;
  readonly siteId: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Hr.shifts");
  const dialog = useRef<DialogCompletionHandle>(null);
  const [pending, setPending] = useState(false);
  const completed = useDialogCompletion(pending, dialog, () =>
    onOpenChange(false),
  );
  const isNew = target?.id === null;
  const ready = target !== null && (isNew || row !== undefined);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={onOpenChange}
      backPending={pending}
      completionRef={dialog}
    >
      <DialogContent closeLabel={t("closeDialog")} size="sm">
        <DialogHeader>
          <DialogTitle>{isNew ? t("add") : t("editTitle")}</DialogTitle>
        </DialogHeader>
        {ready ? (
          <ShiftForm
            key={row?.id ?? "new"}
            row={row}
            siteId={siteId}
            onPending={setPending}
            onSaved={completed}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface ShiftDraft {
  code: string;
  name: string;
  description: string;
  color: ShiftColor;
  startTime: string;
  endTime: string;
  endsNextDay: boolean;
  breakMinutes: string;
  active: boolean;
}

function ShiftForm({
  row: opened,
  siteId,
  onPending,
  onSaved,
}: {
  readonly row: ShiftRow | undefined;
  readonly siteId: string;
  readonly onPending: (pending: boolean) => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations("Hr.shifts");
  const form = useTranslations("Hr.form");
  const refusal = useRefusalFields();
  const id = useId();
  const save = useMutation(hrRefs.saveShift);
  // The version this editor opened; a concurrent edit is refused as stale.
  const [row] = useState(opened);
  const op = useAsyncOperation({
    scope: `shift:${siteId}:${row?.id ?? "new"}`,
    describeError: () => "",
    navigation: "owned",
  });
  const write = useHrWrite(
    `shift:${siteId}:${row?.id ?? "new"}:${row?.version ?? 0}`,
  );
  useLayoutEffect(() => {
    onPending(write.pending);
    return () => onPending(false);
  }, [onPending, write.pending]);
  const [initial] = useState<ShiftDraft>(() => ({
    code: row?.code ?? "",
    name: row?.name ?? "",
    description: row?.description ?? "",
    color: row?.color ?? "sky",
    startTime: row?.startTime ?? "08:00",
    endTime: row?.endTime ?? "17:00",
    endsNextDay: row?.endsNextDay ?? false,
    breakMinutes: String(row?.breakMinutes ?? 60),
    active: (row?.status ?? "ACTIVE") === "ACTIVE",
  }));
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const guard = useDraftGuard(
    write.state.kind !== "SAVED" && dirty,
    () => {
      setDraft(initial);
      setErrors({});
    },
    write.pending,
  );
  const set = <Key extends keyof ShiftDraft>(
    key: Key,
    value: ShiftDraft[Key],
  ) => setDraft((current) => ({ ...current, [key]: value }));
  const finish = (result: HrWriteState<unknown>) => {
    setErrors(refusal(result));
    // The guard's history buffer leaves first; then the Dialog completes.
    if (result.kind === "SAVED") guard.settle(() => op.complete(onSaved));
  };
  const send = async () => {
    const next: Record<string, string> = {};
    if (draft.code.trim() === "") next.code = t("required");
    if (draft.name.trim() === "") next.name = t("required");
    const breakMinutes = Number(draft.breakMinutes);
    if (!Number.isSafeInteger(breakMinutes) || breakMinutes < 0)
      next.breakMinutes = t("breakInvalid");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const description = draft.description.trim();
    await op.run(
      () =>
        write.submit((requestId) =>
          save({
            requestId,
            warehouseId: siteId,
            ...(row === undefined
              ? {}
              : { shiftId: row.id, expectedVersion: row.version }),
            code: draft.code.trim(),
            name: draft.name.trim(),
            ...(description === "" ? {} : { description }),
            color: draft.color,
            status: draft.active ? "ACTIVE" : "INACTIVE",
            startTime: draft.startTime,
            endTime: draft.endTime,
            endsNextDay: draft.endsNextDay,
            breakMinutes,
          }),
        ),
      finish,
    );
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      <fieldset disabled={write.locked} className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={`${id}-code`}
            label={t("code")}
            required
            hint={t("codeHint")}
            error={errors.code}
          >
            {(field) => (
              <Input
                {...field}
                value={draft.code}
                maxLength={20}
                autoComplete="off"
                onChange={(e) => set("code", e.target.value)}
              />
            )}
          </FormField>
          <div className="grid content-start gap-2">
            <Label htmlFor={`${id}-color`}>{t("color")}</Label>
            <SelectControl
              id={`${id}-color`}
              value={draft.color}
              onValueChange={(value) => set("color", value as ShiftColor)}
              placeholder={t("color")}
              emptyLabel={t("color")}
              options={COLORS.map((color) => ({
                value: color,
                label: t(`colors.${color}`),
              }))}
            />
          </div>
        </div>
        <FormField
          id={`${id}-name`}
          label={t("name")}
          required
          error={errors.name}
        >
          {(field) => (
            <Input
              {...field}
              value={draft.name}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => set("name", e.target.value)}
            />
          )}
        </FormField>
        <FormField
          id={`${id}-description`}
          label={t("description")}
          error={errors.description}
        >
          {(field) => (
            <Input
              {...field}
              value={draft.description}
              maxLength={500}
              autoComplete="off"
              onChange={(e) => set("description", e.target.value)}
            />
          )}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            id={`${id}-start`}
            label={t("start")}
            required
            error={errors.startTime}
          >
            {(field) => (
              <Input
                {...field}
                type="time"
                value={draft.startTime}
                onChange={(e) => set("startTime", e.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-end`}
            label={t("end")}
            required
            error={errors.endTime}
          >
            {(field) => (
              <Input
                {...field}
                type="time"
                value={draft.endTime}
                onChange={(e) => set("endTime", e.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-break`}
            label={t("breakMinutes")}
            required
            error={errors.breakMinutes}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={draft.breakMinutes}
                onChange={(e) => set("breakMinutes", e.target.value)}
              />
            )}
          </FormField>
        </div>
        <label className="flex min-h-touch items-center gap-2 text-sm text-text">
          <CheckboxControl
            checked={draft.endsNextDay}
            onChange={(e) => set("endsNextDay", e.target.checked)}
          />
          {t("endsNextDay")}
        </label>
        <label className="flex min-h-touch items-center gap-2 text-sm text-text">
          <CheckboxControl
            checked={draft.active}
            onChange={(e) => set("active", e.target.checked)}
          />
          {t("activeLabel")}
        </label>
      </fieldset>
      <WriteFeedback
        state={write.state}
        onRetry={() => void op.run(() => write.retry(), finish)}
      />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={write.pending}>
            {form("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={write.locked}>
          {write.pending ? form("submitting") : t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
