"use client";

import { KeyRound, UserRoundX } from "lucide-react";
import { useId } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useCan } from "@/hooks/useCan";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";

import { HrQueryState } from "../HrShared";
import { RangeControl } from "./RangeControl";
import { firstOfNextMonth } from "./ruleVersions";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";

/** The company's ages, notice and leavers; a save replaces all of it. */
interface PeoplePolicy {
  readonly probationDays: number;
  readonly maleRetirementAge: number;
  readonly femaleRetirementAge: number;
  readonly socialSecurityAge: number;
  readonly noticeDays: number;
  readonly leaverAccessDays: number;
  readonly leaverAccessFrom: string | null;
  readonly version: number;
}

const DAYS = Array.from({ length: 31 }, (_, day) => day);

/** Whether HR access closes by itself after somebody's last day. */
export function LeaverRules() {
  const outcome = useQuery(hrRefs.peoplePolicy, {}) as
    | undefined
    | { readonly ok: false; readonly requestId: string }
    | { readonly ok: true; readonly value: PeoplePolicy };
  return (
    <HrQueryState outcome={outcome}>
      {() => (outcome?.ok ? <LeaverForm policy={outcome.value} /> : null)}
    </HrQueryState>
  );
}

function LeaverForm({ policy }: { readonly policy: PeoplePolicy }) {
  const { t } = useSettingsWords();
  const id = useId();
  const { today } = useHrAccess();
  const mayOpenAccess = useCan("accessAdministration", "read");
  const { version, leaverAccessDays, leaverAccessFrom, ...others } = policy;
  const save = useMutation(hrRefs.savePeoplePolicy);
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: "people-policy",
    // No date is off: nothing is removed until there is one.
    saved: { days: leaverAccessDays, from: leaverAccessFrom },
    version,
    stale: "VERSION_CONFLICT",
  });
  const on = draft.from !== null;
  return (
    <form
      noValidate
      className="max-w-3xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.from !== "")
          submit((requestId, expectedVersion) =>
            save({
              requestId,
              expectedVersion,
              ...others,
              leaverAccessDays: draft.days,
              ...(draft.from === null ? {} : { leaverAccessFrom: draft.from }),
            } as never),
          );
      }}
    >
      <RowList flush>
        <ListRow
          leading={
            <UserRoundX
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={t("leavers.close")}
          facts={t("leavers.roles")}
          actions={
            <AnimatedToggle
              checked={on}
              disabled={write.locked}
              label={t("leavers.close")}
              onChange={(next) =>
                change({
                  ...draft,
                  from: !next
                    ? null
                    : (leaverAccessFrom ??
                      (today == null ? "" : firstOfNextMonth(today))),
                })
              }
            />
          }
        />
        <ListRow
          leading={
            <KeyRound
              aria-hidden="true"
              className="size-5 shrink-0 text-muted"
            />
          }
          title={<span className="font-normal">{t("leavers.others")}</span>}
          {...(mayOpenAccess ? { href: ROUTES.access } : {})}
        />
      </RowList>
      {draft.from === null ? null : (
        <div className="space-y-2">
          <RangeControl
            label={t("leavers.after")}
            steps={DAYS}
            value={draft.days}
            format={(days) =>
              days === 0
                ? t("leavers.sameDay")
                : t("leavers.days", { count: days })
            }
            disabled={write.locked}
            onChange={(days) => change({ ...draft, days })}
          />
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 sm:justify-start">
            <label htmlFor={`${id}-from`} className="text-sm leading-6">
              {t("leavers.from")}
            </label>
            <Input
              id={`${id}-from`}
              type="date"
              required
              value={draft.from}
              disabled={write.locked}
              className="w-auto min-w-0 px-2"
              onChange={(event) =>
                change({ ...draft, from: event.target.value })
              }
            />
          </div>
        </div>
      )}
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={
          draft.from === ""
            ? t("dateMissing")
            : dirty
              ? undefined
              : t("unchanged")
        }
        locked={write.locked}
      />
    </form>
  );
}
