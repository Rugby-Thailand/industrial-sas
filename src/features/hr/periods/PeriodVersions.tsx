"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectControl } from "@/components/ui/SelectControl";
import { hrRefs } from "@/lib/convex/hrApi";
import { useUrlBackedState } from "@/lib/deepLink";

import { formatDateTime } from "../format";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError } from "../HrShared";
import type { PeriodPreview } from "./preview";

/**
 * The versions of a period and why it was opened again: one line until
 * somebody needs another version.
 */
export function PeriodVersions({
  preview: { period, view, versions, versionsComplete },
  version,
  onVersion,
}: {
  readonly preview: PeriodPreview;
  readonly version: number | undefined;
  readonly onVersion: (version: number | undefined) => void;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const id = useId();
  const closed = (entry: {
    readonly version: number;
    readonly closedAt: number;
  }) => ({
    value: String(entry.version),
    label: t("closedOption", {
      version: entry.version,
      at: formatDateTime(entry.closedAt, locale, period.timezone),
    }),
  });
  const options = [
    ...(period.status !== "CLOSED"
      ? [
          {
            value: "",
            label: t("currentDraft", { version: period.draftVersion }),
          },
        ]
      : []),
    ...versions.map(closed),
    // An older version opened by number stays selectable in the list.
    ...(view.kind === "CLOSED" &&
    !versions.some((entry) => entry.version === view.version)
      ? [closed(view)]
      : []),
  ];
  const selected =
    version !== undefined
      ? String(version)
      : period.status !== "CLOSED"
        ? ""
        : String(period.latestClosedVersion);
  const hasVersions = options.length > 1 || !versionsComplete;
  const reason =
    period.revisionReason && period.status !== "CLOSED"
      ? period.revisionReason
      : null;
  // A linked version, or a draft that cannot be shown, opens the list (the
  // other versions are where to go next); it follows Back/Forward too.
  const [open, setOpen] = useUrlBackedState(
    `${version ?? ""}:${view.kind}`,
    version !== undefined || view.kind === "TIMEZONE_UNSUPPORTED",
  );
  if (!hasVersions && reason === null) return null;
  return (
    <Disclosure
      plain
      keepMounted
      label={t("versions")}
      badge={options.length > 1 ? options.length : undefined}
      open={open}
      onToggle={setOpen}
      className="border-t border-border"
      contentClassName="space-y-3"
      testId="hr-period-versions"
    >
      {reason === null ? null : (
        <p className="text-sm break-words text-text">
          {t("revisionReason", { reason })}
        </p>
      )}
      {hasVersions ? (
        <div className="flex flex-wrap items-end gap-3">
          {options.length > 1 ? (
            <div className="grid w-full gap-2 sm:w-80">
              <Label htmlFor={`${id}-version`}>{t("versionLabel")}</Label>
              <SelectControl
                id={`${id}-version`}
                value={selected}
                onValueChange={(value) =>
                  onVersion(value === "" ? undefined : Number(value))
                }
                placeholder={t("versionLabel")}
                emptyLabel={t("versionLabel")}
                options={options}
              />
            </div>
          ) : null}
          {versionsComplete ? null : (
            <>
              <VersionNumberPicker
                latest={period.latestClosedVersion}
                listed={versions.length}
                onOpen={onVersion}
              />
              <AllVersions
                periodId={period.id}
                timezone={period.timezone}
                shown={view.kind === "CLOSED" ? view.version : undefined}
                onOpen={onVersion}
              />
            </>
          )}
        </div>
      ) : null}
    </Disclosure>
  );
}

/**
 * Every closed version, newest first, a page at a time, so versions older
 * than the selector's newest ones are discoverable, not only by number.
 */
function AllVersions({
  periodId,
  timezone,
  shown,
  onOpen,
}: {
  readonly periodId: string;
  readonly timezone: string;
  readonly shown: number | undefined;
  readonly onOpen: (version: number) => void;
}) {
  const t = useTranslations("Hr.period");
  const [open, setOpen] = useState(false);
  return (
    <Disclosure
      plain
      keepMounted
      label={t("allVersions")}
      open={open}
      onToggle={setOpen}
      className="w-full"
      contentClassName="space-y-3"
      testId="hr-period-all-versions"
    >
      {open ? (
        <AllVersionsList
          periodId={periodId}
          timezone={timezone}
          shown={shown}
          onOpen={onOpen}
        />
      ) : null}
    </Disclosure>
  );
}

function AllVersionsList({
  periodId,
  timezone,
  shown,
  onOpen,
}: {
  readonly periodId: string;
  readonly timezone: string;
  readonly shown: number | undefined;
  readonly onOpen: (version: number) => void;
}) {
  const t = useTranslations("Hr.period");
  const locale = useLocale();
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodVersionsPage,
    { periodId },
    `period-versions:${periodId}`,
  );
  return (
    <>
      <HrPagedState<typeof hrRefs.periodVersionsPage>
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, rows, { busy }) => (
          <ul className="space-y-1">
            {rows.map((version) => (
              <li key={version.id}>
                <Button
                  type="button"
                  variant={version.version === shown ? "active" : "ghost"}
                  aria-pressed={version.version === shown}
                  disabled={busy}
                  onClick={() => onOpen(version.version)}
                >
                  {t("closedOption", {
                    version: version.version,
                    at: formatDateTime(version.closedAt, locale, timezone),
                  })}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </HrPagedState>
      <CursorPagination {...paging} label={t("allVersionsPagination")} />
    </>
  );
}

/** Opens any closed version by number when more exist than the list shows. */
function VersionNumberPicker({
  latest,
  listed,
  onOpen,
}: {
  readonly latest: number;
  readonly listed: number;
  readonly onOpen: (version: number) => void;
}) {
  const t = useTranslations("Hr.period");
  const id = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const open = (event: FormEvent) => {
    event.preventDefault();
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > latest) {
      setError(t("versionNumberInvalid", { latest }));
      return;
    }
    setError(undefined);
    onOpen(number);
  };
  return (
    <form
      onSubmit={open}
      noValidate
      className="flex flex-wrap items-end gap-3"
      data-testid="hr-version-number"
    >
      <div className="w-full sm:w-48">
        <FormField
          id={`${id}-number`}
          label={t("versionNumber")}
          hint={t("versionNumberHint", { listed, latest })}
          {...(error === undefined ? {} : { error })}
        >
          {(field) => (
            <Input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={latest}
              step={1}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </FormField>
      </div>
      <Button type="submit" variant="outline">
        {t("openVersion")}
      </Button>
    </form>
  );
}
