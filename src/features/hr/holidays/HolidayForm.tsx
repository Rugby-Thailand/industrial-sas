"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation } from "@/lib/convex/react";

import { isIsoDate } from "../../../../convex/model/hr/calendar";
import {
  commonEra,
  FIRST_HOLIDAY_YEAR,
  holidayYearFits,
  LAST_HOLIDAY_YEAR,
} from "../../../../convex/model/hr/thaiHolidays";
import { shortDate } from "../parts/shortDate";
import type { HrWriteState } from "../useHrWrite";
import { HolidayFeedback } from "./HolidayFeedback";
import { useHolidayWrite } from "./useHolidayWrite";
import type { Holiday } from "./yearList";

/**
 * One date: a new one, or another name for one that is there. The form stays
 * for the next date after a new one was saved.
 */
export function HolidayForm({
  siteId,
  year,
  holiday,
  holidays,
  onLeave,
  onClose,
}: {
  readonly siteId: string;
  /** The year on the page; a date of another year ends the form. */
  readonly year: number;
  /** The holiday to rename; without it a date is added. */
  readonly holiday?: Holiday;
  readonly holidays: readonly Holiday[];
  /** After a save that has no more to do here. */
  readonly onLeave: (date: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("Hr.holidayYear");
  const locale = useLocale();
  const id = useId();
  const canCreate = useCan("companyHolidays", "create");
  const canUpdate = useCan("companyHolidays", "update");
  const save = useMutation(hrRefs.saveHoliday);
  const write = useHolidayWrite(`holiday:${siteId}`);
  const start = {
    date: holiday?.date ?? "",
    name: holiday?.name ?? "",
    nameEn: holiday?.nameEn ?? "",
  };
  const [draft, setDraft] = useState(start);
  const [errors, setErrors] = useState<{ date?: string; name?: string }>({});
  const dirty =
    draft.date !== start.date ||
    draft.name !== start.name ||
    draft.nameEn !== start.nameEn;
  const guard = useDraftGuard(
    dirty && write.state.kind !== "SAVED",
    () => {
      setDraft(start);
      setErrors({});
    },
    write.pending,
  );

  const same =
    holiday ?? holidays.find((candidate) => candidate.date === draft.date);
  // Somebody who may add but not change sees the name that is there.
  const fixed = same !== undefined && !canUpdate;
  const blocked = same === undefined && draft.date !== "" && !canCreate;
  const shown = fixed ? { ...same, nameEn: same.nameEn ?? "" } : draft;

  const change = (patch: Partial<typeof draft>) => {
    // Typing after a save starts the next holiday: the finished write no
    // longer speaks for it, so the new text is guarded as unsent.
    if (write.state.kind !== "PENDING") write.reset();
    setDraft((current) => ({ ...current, ...patch }));
  };
  const settled = (state: HrWriteState<unknown>, date = draft.date) => {
    if (state.kind !== "SAVED") return;
    setDraft(start);
    // Settling ends the guard, so a form that stays keeps it for the next date.
    if (holiday !== undefined || !date.startsWith(`${year}-`))
      guard.settle(() => onLeave(date));
  };
  const era = locale === "th" ? 543 : 0;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (write.locked || fixed || blocked) return;
    const next: typeof errors = {
      ...(!isIsoDate(draft.date)
        ? { date: t("dateRequired") }
        : holidayYearFits(Number(draft.date.slice(0, 4)))
          ? {}
          : {
              date: t("yearOutside", {
                first: FIRST_HOLIDAY_YEAR + era,
                last: LAST_HOLIDAY_YEAR + era,
              }),
            }),
      ...(draft.name.trim() === "" ? { name: t("nameRequired") } : {}),
    };
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const args = {
      warehouseId: siteId,
      date: draft.date,
      name: draft.name.trim(),
      nameEn: draft.nameEn.trim(),
    };
    settled(
      await write.submit(
        same === undefined ? t("add") : t("rename", { name: same.name }),
        (requestId) => save({ requestId, ...args }),
      ),
      args.date,
    );
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={
        holiday === undefined ? t("add") : t("rename", { name: holiday.name })
      }
      data-testid="company-holidays-form"
      className="space-y-3 py-2"
    >
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
        {holiday === undefined ? (
          <FormField
            id={`${id}-date`}
            label={t("date")}
            required
            error={errors.date}
          >
            {(field) => (
              <Input
                {...field}
                type="date"
                disabled={write.locked}
                value={draft.date}
                onChange={(event) => {
                  const date = commonEra(event.target.value);
                  const there = holidays.find((item) => item.date === date);
                  change({
                    date,
                    ...(there === undefined
                      ? {}
                      : { name: there.name, nameEn: there.nameEn ?? "" }),
                  });
                }}
              />
            )}
          </FormField>
        ) : (
          <p className="self-center text-sm font-medium tabular-nums">
            {shortDate(holiday.date, locale, { weekday: true })}
          </p>
        )}
        <FormField
          id={`${id}-name`}
          label={t("name")}
          required
          error={errors.name}
          hint={fixed ? t("nameFixed") : blocked ? t("cannotAdd") : undefined}
        >
          {(field) => (
            <Input
              {...field}
              value={shown.name}
              readOnly={fixed}
              disabled={write.locked}
              maxLength={120}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </FormField>
        <FormField id={`${id}-name-en`} label={t("nameEn")}>
          {(field) => (
            <Input
              {...field}
              lang="en"
              value={shown.nameEn}
              readOnly={fixed}
              disabled={write.locked}
              maxLength={120}
              onChange={(event) => change({ nameEn: event.target.value })}
            />
          )}
        </FormField>
      </div>
      <div className="flex items-center justify-end gap-2">
        <div className="min-w-0 flex-1">
          <HolidayFeedback
            write={write}
            saved={
              <p role="status" className="text-sm font-semibold text-success">
                {t("saved")}
              </p>
            }
            onSettled={settled}
          />
        </div>
        <IconButton
          label={t("close")}
          disabled={write.pending}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </IconButton>
        <Button
          type="submit"
          disabled={write.locked || fixed || blocked}
          pending={write.pending}
          data-testid="company-holiday-save"
        >
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
