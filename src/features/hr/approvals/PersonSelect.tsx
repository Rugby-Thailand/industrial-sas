"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { SelectControl } from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";

import { HrInterrupted, HrSearchField, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError } from "../HrShared";

export interface Person {
  readonly userId: string;
  readonly displayName: string;
}

/**
 * Somebody who can decide: everybody with access to HR but the reader. The
 * search appears only when they do not fit in one page.
 */
export function PersonSelect({
  id,
  label,
  surface,
  value,
  onChange,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  readonly id: string;
  readonly label: string;
  readonly surface: string;
  readonly value: Person | null;
  readonly onChange: (person: Person) => void;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string | undefined;
}) {
  const t = useTranslations("Hr.approvals.people");
  const [search, setSearch] = useState("");
  const { view, paging } = useHrPagedQuery(
    hrRefs.standInChoices,
    search === "" ? {} : { search },
    surface,
    null,
    false,
    50,
  );
  const rows = view.kind === "ready" ? view.rows : [];
  // Whoever was chosen stays in the list while another page is shown.
  const people =
    value === null || rows.some((row) => row.userId === value.userId)
      ? rows
      : [value, ...rows];
  if (view.kind === "interrupted") return <HrInterrupted view={view} compact />;
  if (view.kind === "refused") return <HrInlineError code={view.code} />;
  if (view.kind === "denied") return <HrInlineError code="PERMISSION_DENIED" />;
  return (
    <div className="min-w-0 space-y-2">
      {search !== "" || paging.canNext || paging.canPrevious ? (
        <HrSearchField
          id={`${id}-search`}
          label={t("search")}
          value={search}
          onSettled={setSearch}
          className="w-full"
        />
      ) : null}
      <SelectControl
        id={id}
        label={label}
        value={value?.userId ?? ""}
        options={people.map((row) => ({
          value: row.userId,
          label: row.displayName,
        }))}
        onValueChange={(next) => {
          const person = people.find((row) => row.userId === next);
          if (person) onChange(person);
        }}
        placeholder={t("choose")}
        emptyLabel={view.kind === "loading" ? t("choose") : t("none")}
        pending={view.kind === "loading"}
        disabled={disabled}
        invalid={invalid}
        size="compact"
        {...(describedBy === undefined ? {} : { describedBy })}
      />
      <CursorPagination {...paging} label={t("pages")} />
    </div>
  );
}
