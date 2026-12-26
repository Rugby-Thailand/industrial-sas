"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

import { addDays } from "../format";
import { weekText } from "./dates";
import { weekStart } from "./weekModel";

/** ‹ 28 ธ.ค. – 3 ม.ค. › — the week in the middle opens a jump to any date. */
export function WeekPicker({
  from,
  today,
  disabled,
  onChange,
}: {
  /** The Monday of the week on screen. */
  readonly from: string;
  readonly today: string;
  readonly disabled: boolean;
  readonly onChange: (monday: string) => void;
}) {
  const t = useTranslations("Hr.shifts.week");
  const locale = useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  const week = weekText(from, addDays(from, 6), locale);
  const current = weekStart(today);
  const go = (monday: string) => {
    setOpen(false);
    if (monday !== from) onChange(monday);
  };
  return (
    <div className="flex items-center">
      <IconButton
        label={t("previous")}
        disabled={disabled}
        onClick={() => onChange(addDays(from, -7))}
      >
        <ChevronLeft aria-hidden="true" />
      </IconButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            aria-label={t("choose", { week })}
            className="px-1 font-semibold text-text tabular-nums"
          >
            {week}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="center" className="grid gap-3 p-3">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-date`}>{t("goTo")}</Label>
            <Input
              id={`${id}-date`}
              type="date"
              defaultValue={from}
              onChange={(event) => {
                const monday = weekStart(event.target.value);
                // A year still being typed is not a place to go.
                if (monday !== null && monday >= "2000") go(monday);
              }}
            />
          </div>
          {current === null || current === from ? null : (
            <Button type="button" variant="outline" onClick={() => go(current)}>
              {t("thisWeek")}
            </Button>
          )}
        </PopoverContent>
      </Popover>
      <IconButton
        label={t("next")}
        disabled={disabled}
        onClick={() => onChange(addDays(from, 7))}
      >
        <ChevronRight aria-hidden="true" />
      </IconButton>
    </div>
  );
}
