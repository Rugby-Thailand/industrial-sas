"use client";

import { useMutation } from "convex/react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  type SheetCompletionHandle,
} from "@/components/ui/sheet";
import {
  DASHBOARD_SETTING_FIELDS,
  DASHBOARD_SETTING_LIMITS,
  dashboardSettingProblem,
  type DashboardSettingField,
  type DashboardSettingsValues,
} from "../../../convex/model/dashboard/settings";
import { commandRefs } from "./dashboardApi";

type Form = Record<DashboardSettingField, string>;
const toForm = (values: DashboardSettingsValues): Form =>
  Object.fromEntries(
    DASHBOARD_SETTING_FIELDS.map((field) => [field, String(values[field])]),
  ) as Form;
const fromForm = (form: Form): DashboardSettingsValues =>
  Object.fromEntries(
    DASHBOARD_SETTING_FIELDS.map((field) => [
      field,
      form[field].trim() === "" ? Number.NaN : Number(form[field]),
    ]),
  ) as unknown as DashboardSettingsValues;

/**
 * The warehouse's cut-off day and alert limits, shared by every widget and
 * everyone. Configure only. Saves with the version the form started from;
 * a newer save loads its values instead of overwriting them.
 */
export function SettingsSheet({
  warehouseId,
  settings,
  version,
}: {
  readonly warehouseId: string;
  readonly settings: DashboardSettingsValues;
  readonly version: number;
}) {
  const t = useTranslations("InventoryDashboard.settings");
  const [open, setOpen] = useState(false);
  const completion = useRef<SheetCompletionHandle | null>(null);
  return (
    <Sheet open={open} onOpenChange={setOpen} completionRef={completion}>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" size="sm">
          <SlidersHorizontal aria-hidden />
          {t("open")}
        </Button>
      </SheetTrigger>
      <SheetContent
        className="max-w-md gap-0 data-[side=right]:w-full"
        closeLabel={t("close")}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-14">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>
        {open ? (
          <SettingsForm
            warehouseId={warehouseId}
            settings={settings}
            version={version}
            completion={completion}
            close={() => setOpen(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SettingsForm({
  warehouseId,
  settings,
  version,
  completion,
  close,
}: {
  readonly warehouseId: string;
  readonly settings: DashboardSettingsValues;
  readonly version: number;
  readonly completion: React.RefObject<SheetCompletionHandle | null>;
  /** Closes the sheet even when its history entry is already gone. */
  readonly close: () => void;
}) {
  const t = useTranslations("InventoryDashboard.settings");
  const save = useMutation(commandRefs.saveSettings);
  const [base, setBase] = useState({ settings, version });
  const [form, setForm] = useState(() => toForm(settings));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{
    readonly tone: "warning" | "danger";
    readonly text: string;
  } | null>(null);
  const [invalid, setInvalid] = useState<DashboardSettingField | null>(null);
  const id = useId();
  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(base.settings));
  const guard = useNavigationDraft({
    dirty,
    pending,
    discard: () => {
      setForm(toForm(base.settings));
      setMessage(null);
      setInvalid(null);
    },
  });
  async function submit() {
    const values = fromForm(form);
    const field = dashboardSettingProblem(values);
    if (field !== null) {
      setInvalid(field);
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const outcome = await save({
        warehouseId,
        expectedVersion: base.version,
        settings: values,
      });
      if (!outcome.ok) {
        setMessage({ tone: "danger", text: t("denied") });
        return;
      }
      const answer = outcome.value;
      if (answer.ok) {
        setBase({ settings: values, version: answer.version });
        guard.settle(() => completion.current?.complete(close));
        return;
      }
      if (answer.settings && answer.version !== undefined) {
        // STALE_VERSION: load what was saved meanwhile, at its version.
        setBase({ settings: answer.settings, version: answer.version });
        setForm(toForm(answer.settings));
        setMessage({ tone: "warning", text: t("stale") });
      } else setInvalid(answer.field ?? DASHBOARD_SETTING_FIELDS[0]!);
    } catch {
      setMessage({ tone: "danger", text: t("failed") });
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset
        disabled={pending}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
      >
        {message ? (
          <Notice tone={message.tone} role="alert" title={message.text} />
        ) : null}
        {DASHBOARD_SETTING_FIELDS.map((field) => {
          const { min, max, integer } = DASHBOARD_SETTING_LIMITS[field];
          const inputId = `${id}-${field}`;
          const hintId = `${inputId}-hint`;
          return (
            <div key={field} className="space-y-1">
              <label htmlFor={inputId} className="text-sm font-semibold">
                {t(`fields.${field}.label`)}
              </label>
              <Input
                id={inputId}
                type="number"
                inputMode={integer ? "numeric" : "decimal"}
                min={min}
                max={max}
                step={integer ? 1 : 0.1}
                value={form[field]}
                aria-describedby={hintId}
                aria-invalid={invalid === field || undefined}
                onChange={(event) => {
                  setForm({ ...form, [field]: event.target.value });
                  if (invalid === field) setInvalid(null);
                }}
              />
              <p
                id={hintId}
                className={
                  invalid === field
                    ? "text-xs text-danger"
                    : "text-xs text-muted"
                }
              >
                {t(`fields.${field}.hint`)} {t("range", { min, max })}
              </p>
            </div>
          );
        })}
      </fieldset>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border p-4">
        <SheetClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            {t("cancel")}
          </Button>
        </SheetClose>
        <Button
          type="submit"
          disabled={pending || !dirty}
          aria-busy={pending || undefined}
        >
          {pending ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
}
