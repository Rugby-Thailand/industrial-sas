"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { SheetTrigger } from "@/components/ui/sheet";

import {
  filterRangeIssue,
  HrFilterRange,
  type FilterRange,
} from "../HrFilterRange";
import { HrFilterSheet } from "../HrFilterSheet";

/** The days shown, by name; the button opens the choice of other days. */
export function RangeButton({
  name,
  range,
  today,
  onChange,
}: {
  readonly name: string;
  readonly range: FilterRange;
  readonly today: string;
  readonly onChange: (range: FilterRange) => void;
}) {
  const t = useTranslations("Hr.timeSheet");
  const id = useId();
  const focus = useRef(`${id}-from`);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  return (
    <HrFilterSheet
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(range);
        setOpen(next);
      }}
      title={t("range")}
      focus={focus}
      trigger={
        <SheetTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="px-1.5 text-base font-semibold"
          >
            <span className="sr-only">{t("range")} </span>
            {name}
            <ChevronDown aria-hidden="true" className="text-muted" />
          </Button>
        </SheetTrigger>
      }
      onApply={() => onChange({ from: draft.from, to: draft.to })}
      applyDisabled={filterRangeIssue(draft, today) !== undefined}
    >
      <HrFilterRange
        id={id}
        {...draft}
        max={today}
        onChange={setDraft}
        onPreset={setDraft}
      />
    </HrFilterSheet>
  );
}
