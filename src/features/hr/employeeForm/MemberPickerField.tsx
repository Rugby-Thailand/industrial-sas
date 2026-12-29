"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";

import {
  HrInterrupted,
  HrSearchField,
  useHrPagedQuery,
  type HrPageRow,
} from "../HrPagedList";
import { useHrError } from "../HrShared";

export type MemberOption = HrPageRow<typeof hrRefs.memberOptionsPage>;

/**
 * A member selector over every active member: a search narrows the
 * options across the whole organization and further pages stay reachable.
 * The current choice keeps its name even when it is not among the shown
 * options; the server re-validates the member on save.
 */
export function MemberPickerField({
  id,
  surface,
  label,
  hint,
  value,
  known,
  onChange,
  error,
  none,
  option,
}: {
  readonly id: string;
  readonly surface: string;
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
  readonly known:
    { readonly userId: string; readonly label: string } | undefined;
  readonly onChange: (value: string, label?: string) => void;
  readonly error: string | undefined;
  readonly none: string;
  readonly option: (
    member: MemberOption,
  ) => { value: string; label: string; disabled?: boolean } | null;
}) {
  const t = useTranslations("Hr.employees");
  const message = useHrError();
  const [search, setSearch] = useState("");
  const { view, paging } = useHrPagedQuery(
    hrRefs.memberOptionsPage,
    search === "" ? {} : { search },
    surface,
  );
  // Names of choices made from earlier pages or searches.
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>(
    known === undefined ? {} : { [known.userId]: known.label },
  );
  // Options of a previous page (or search) while the next loads are not
  // choosable: the select stays pending until the current page is ready.
  const busy =
    view.kind === "loading" || (view.kind === "ready" && view.updating);
  const shown =
    view.kind === "ready" && !view.updating
      ? view.rows.flatMap((member) => {
          const entry = option(member);
          return entry === null ? [] : [entry];
        })
      : [];
  const selectedLabel = chosen[value];
  const options = [
    { value: "", label: none },
    ...(value !== "" && !shown.some((entry) => entry.value === value)
      ? [{ value, label: selectedLabel ?? t("selectedMember") }]
      : []),
    ...shown,
  ];
  const failure =
    view.kind === "refused"
      ? message(view.code)
      : view.kind === "denied"
        ? message("NOT_FOUND")
        : undefined;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <SelectField
        id={id}
        label={label}
        {...(hint === undefined ? {} : { hint })}
        value={value}
        onChange={(next) => {
          const entry = shown.find((candidate) => candidate.value === next);
          if (entry !== undefined)
            setChosen((current) => ({ ...current, [next]: entry.label }));
          onChange(next, entry?.label);
        }}
        error={error ?? failure}
        options={options}
        placeholder={none}
        empty={t("noMembers")}
        pending={busy}
      />
      {view.kind === "interrupted" ? (
        <HrInterrupted view={view} compact />
      ) : null}
      <HrSearchField
        id={`${id}-search`}
        label={t("memberSearch", { field: label })}
        placeholder={t("memberSearchHint")}
        value={search}
        onSettled={setSearch}
        className="w-full"
      />
      {view.kind === "ready" &&
      !view.updating &&
      shown.length === 0 &&
      search !== "" ? (
        <p className="text-xs text-muted" role="status">
          {t("memberNoMatches")}
        </p>
      ) : null}
      <CursorPagination
        {...paging}
        label={t("memberPagination", { field: label })}
      />
    </div>
  );
}

export function SelectField({
  id,
  label,
  hint,
  required = false,
  value,
  onChange,
  options,
  error,
  placeholder,
  empty,
  pending,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly required?: boolean;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: readonly {
    value: string;
    label: string;
    disabled?: boolean;
  }[];
  readonly error?: string | undefined;
  readonly placeholder: string;
  readonly empty: string;
  readonly pending?: boolean;
}) {
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="text-danger" aria-hidden="true">
            {" "}
            *
          </span>
        ) : null}
      </Label>
      <SelectControl
        id={id}
        value={value}
        onValueChange={onChange}
        options={options}
        required={required}
        placeholder={placeholder}
        emptyLabel={empty}
        invalid={error !== undefined}
        describedBy={describedBy}
        pending={pending ?? false}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-xs leading-relaxed text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
