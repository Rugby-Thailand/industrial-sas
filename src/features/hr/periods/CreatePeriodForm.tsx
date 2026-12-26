"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { useDraftGuard } from "@/components/providers/draftGuard";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useTaskCompletion } from "@/hooks/useTaskCompletion";
import { hrRefs } from "@/lib/convex/hrApi";
import { hrPeriodPath } from "@/lib/navigation";

import { addDays } from "../format";
import { DateRangeFields } from "../HistoryScreen";
import { WriteFeedback } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { useHrWrite, type HrWriteState } from "../useHrWrite";

/** One workplace and up to 31 days; last month is suggested. */
export function CreatePeriodForm({
  onCancel,
}: {
  readonly onCancel: () => void;
}) {
  const t = useTranslations("Hr.periods");
  const form = useTranslations("Hr.form");
  const access = useHrAccess();
  const id = useId();
  const create = useMutation(hrRefs.createPeriod);
  const today = access.today ?? "";
  const [initial] = useState(() => ({
    site: access.sites.length === 1 ? access.sites[0]!.id : "",
    range: {
      from: addDays(today.slice(0, 8) + "01", -1).slice(0, 8) + "01",
      to: addDays(today.slice(0, 8) + "01", -1),
    },
  }));
  const [site, setSite] = useState(initial.site);
  const [range, setRange] = useState(initial.range);
  const [siteError, setSiteError] = useState<string>();
  const write = useHrWrite<{ documentId: string }>(
    `period:create:${site}:${range.from}:${range.to}`,
  );
  const complete = useTaskCompletion(write.pending, { retainPage: true });
  // A chosen site or range survives search and links unless discarded; a
  // creation in flight must settle first, so its period can still open.
  const draftControl = useDraftGuard(
    write.state.kind !== "SAVED" &&
      (site !== initial.site ||
        range.from !== initial.range.from ||
        range.to !== initial.range.to),
    () => {
      setSite(initial.site);
      setRange(initial.range);
      setSiteError(undefined);
    },
    write.pending,
  );
  const send = async () => {
    if (site === "") {
      setSiteError(t("siteRequired"));
      return;
    }
    setSiteError(undefined);
    finish(
      await write.submit((requestId) =>
        create({
          requestId,
          warehouseId: site,
          startDate: range.from,
          endDate: range.to,
        }),
      ),
    );
  };
  const finish = (result: HrWriteState<{ documentId: string }>) => {
    // Settle first: the shell removes its history buffer, then navigates, so
    // the new period's Back cannot be consumed by the removal traversal.
    if (result.kind === "SAVED")
      complete(hrPeriodPath(result.value.documentId));
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };
  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-label={t("createTitle")}
      className="space-y-4"
    >
      <p className="text-sm leading-6 text-muted">{t("createIntro")}</p>
      <div className="grid gap-2 sm:max-w-sm">
        <Label htmlFor={`${id}-site`}>{t("site")}</Label>
        <HrSiteSelect
          surface="period-create"
          id={`${id}-site`}
          value={site}
          onChange={setSite}
          disabled={write.locked}
          placeholder={t("chooseSite")}
          emptyLabel={t("noSites")}
          invalid={siteError !== undefined}
          {...(siteError === undefined
            ? {}
            : { describedBy: `${id}-site-error` })}
        />
        {siteError ? (
          <p
            id={`${id}-site-error`}
            role="alert"
            className="text-xs text-danger"
          >
            {siteError}
          </p>
        ) : null}
      </div>
      <fieldset disabled={write.locked} className="min-w-0">
        <DateRangeFields {...range} onChange={setRange} />
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button
          type="submit"
          disabled={write.locked}
          data-testid="hr-period-create"
        >
          {write.pending ? form("submitting") : t("createSubmit")}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            flushSync(() => {
              setSite(initial.site);
              setRange(initial.range);
              setSiteError(undefined);
            });
            draftControl.settle(onCancel);
          }}
          disabled={write.pending}
        >
          {form("cancel")}
        </Button>
      </div>
      <WriteFeedback
        state={write.state}
        onRetry={() => void write.retry().then(finish)}
      />
    </form>
  );
}
